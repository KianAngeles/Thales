import "server-only";

import { AiProvider, DocumentExtractionStatus } from "@prisma/client";
import { ChatStreamInterrupted } from "@/src/lib/ai/chat-stream-interruption";
import {
  buildScannedPdfMessage,
  resolveFallbackGrounding,
  truncateGrounding,
  type AiDocumentContext,
  type FallbackGrounding,
} from "@/src/lib/ai/grounding/fallback";
import { groundingFor } from "@/src/lib/ai/grounding/provider-fit";
import {
  geminiChatModel,
  generateGeminiText,
  isGeminiConfigured,
} from "@/src/lib/ai/gemini/client";
import { streamGeminiStudyPartnerReply } from "@/src/lib/ai/gemini/chat";
import {
  completeChat,
  getGroqProvider,
  getOpenRouterProvider,
  streamChat,
  type ChatCompletionMessage,
  type OpenAiCompatibleProvider,
} from "@/src/lib/ai/providers/index";
import { groundingRule } from "@/src/lib/ai/grounding/level";
import {
  providerChainError,
  type ProviderFailure,
} from "@/src/lib/ai/provider-errors";
import { studentNameRule } from "@/src/lib/ai/prompt/student-name";
import { geminiLimit } from "@/src/features/usage/server/gemini-limit";
import { attemptsForTurn } from "@/src/lib/ai/turn-attempts";
import type {
  GroundingLevel,
  PreferredProvider,
} from "@/src/features/settings/domain/defaults";
import { toMessage } from "@/src/lib/errors";

// Gemini answers first because it is the only provider here that can read
// an uploaded PDF directly. Groq and OpenRouter are text-only stand-ins
// for when Gemini is rate limited, and they answer from the extraction
// captured at upload time (see src/lib/pdf/extraction.ts).

/** Kept as a name for the many call sites; the shape is shared with the
 * generation chain, which grounds its providers the same way. */
export type StudyPartnerDocumentContext = AiDocumentContext;

export type StudyPartnerChainInput = {
  message: string;
  history: Array<{ role: "USER" | "ASSISTANT"; content: string }>;
  document?: StudyPartnerDocumentContext | undefined;
  /**
   * A description of the app's pages and the student's library, so the
   * helper can answer "where do I find X?" with a link. Only supplied for
   * the floating widget; the full chat page is not a navigation surface.
   */
  navigation?: string | undefined;
  /**
   * The student's settings choices, passed in rather than read here so the AI
   * layer stays free of `readPreferences` and of a user id. Both callers
   * already have the user in hand. Omitted, the chain behaves exactly as it
   * did before either setting existed.
   */
  preferredProvider?: PreferredProvider | undefined;
  grounding?: GroundingLevel | undefined;
  /**
   * What the student asked to be called, from `User.displayName`. Undefined
   * when they have not set one, which is the state the prompts were written
   * for and the one they fall back to.
   */
  displayName?: string | null | undefined;
  /** Research chat preserves a usable partial answer when a provider cuts off. */
  checkCompletion?: boolean;
};

export type StudyPartnerChainEvent =
  | {
      type: "meta";
      provider: AiProvider;
      model: string;
      degradedGrounding: boolean;
    }
  | { type: "chunk"; text: string };

export function isAnyChatProviderConfigured() {
  return Boolean(isGeminiConfigured() || getGroqProvider() || getOpenRouterProvider());
}

const houseStyleRules = [
  "- Use **bold** only for key terms or the direct answer, never for whole sentences.",
  "- Use a bullet or numbered list for enumerations of 3 or more items; keep short answers as plain prose.",
  "- Use ### headings only when the answer has multiple genuinely distinct sections; never use a heading for a short answer.",
  "- Use a fenced code block only for real code, commands, or formulas, never for prose.",
  "- Never nest lists more than one level deep.",
];

// Small models follow a demonstrated style far more reliably than a list of
// rules, so the draft call gets one worked example of the house voice.
const houseStyleExample = {
  question: "What is the difference between mitosis and meiosis?",
  answer: [
    "**Mitosis** produces two genetically identical diploid cells, while **meiosis** produces four genetically distinct haploid cells.",
    "",
    "The differences that matter most for exams:",
    "",
    "- **Number of divisions** — mitosis runs one division; meiosis runs two.",
    "- **Daughter cells** — 2 identical cells versus 4 non-identical cells.",
    "- **Chromosome number** — stays diploid versus halving to haploid.",
    "- **Purpose** — growth and tissue repair versus producing gametes.",
    "",
    "Crossing over occurs only in meiosis I, which is what makes the resulting cells genetically distinct.",
  ].join("\n"),
};

function buildFallbackDraftMessages(
  input: StudyPartnerChainInput,
  grounding: FallbackGrounding,
): ChatCompletionMessage[] {
  const nameRule = studentNameRule(input.displayName);
  const systemLines = [
    "You are Thales Study Partner, an AI study assistant inside a document-centered workspace.",
    "Be clear, practical, and academically grounded.",
    "",
    "Rules:",
    "- If document material is provided below, stay grounded in it and say plainly when the answer is not supported by that material.",
    "- If no document material is provided, answer in general study mode and do not claim to have read a document.",
    "- Never invent citations or facts.",
    // The student's own choice about how far a reply may stray. Only stated
    // when there is a document to stray from; with nothing attached it would
    // be an instruction about a source that does not exist.
    ...(grounding.kind === "text" ? [groundingRule(input.grounding)] : []),
    // Unlike grounding, this holds whether or not a document is attached.
    ...(nameRule ? [nameRule] : []),
    "",
    "Your reply is rendered as Markdown. Match the formatting of the example exchange:",
    ...houseStyleRules,
  ];

  if (grounding.kind === "text") {
    systemLines.push(
      "",
      "The following material is from the document the student attached. Treat it as the source of truth.",
      "",
      grounding.text,
    );
  }

  if (input.navigation) {
    systemLines.push("", input.navigation);
  }

  return [
    { role: "system", content: systemLines.join("\n") },
    { role: "user", content: houseStyleExample.question },
    { role: "assistant", content: houseStyleExample.answer },
    ...input.history.map<ChatCompletionMessage>((entry) => ({
      role: entry.role === "USER" ? "user" : "assistant",
      content: entry.content,
    })),
    { role: "user", content: input.message },
  ];
}

function buildReformatMessages(draft: string): ChatCompletionMessage[] {
  return [
    {
      role: "system",
      content: [
        "You rewrite study-assistant answers into a fixed Markdown house style.",
        "Preserve every fact, number, and claim exactly. Do not add, remove, or correct content. Change only formatting and sentence packaging.",
        "",
        "House style:",
        ...houseStyleRules,
        "- No preamble such as \"Here is the reformatted answer\". Output the rewritten answer only.",
      ].join("\n"),
    },
    {
      role: "user",
      content: [
        "BEFORE:",
        "Okay so basically photosynthesis is the process where plants make their food. There are two stages, the first is the light-dependent reactions which happen in the thylakoid membrane and make ATP and NADPH, and the second is the Calvin cycle which happens in the stroma and fixes CO2 into glucose. Hope that helps!!",
      ].join("\n"),
    },
    {
      role: "assistant",
      content: [
        "**Photosynthesis** is the process plants use to convert light energy into glucose.",
        "",
        "It runs in two stages:",
        "",
        "- **Light-dependent reactions** — occur in the thylakoid membrane and produce ATP and NADPH.",
        "- **Calvin cycle** — occurs in the stroma and fixes CO2 into glucose.",
      ].join("\n"),
    },
    { role: "user", content: `BEFORE:\n${draft}` },
  ];
}

function buildGeminiDocumentInput(document: StudyPartnerDocumentContext) {
  const parts = [document.notes.trim()];

  // Gemini normally reads the PDF itself. When the file could not be
  // fetched, the stored extraction is the only grounding it has.
  if (
    !document.file &&
    document.extractionStatus === DocumentExtractionStatus.READY &&
    document.extractedText.trim()
  ) {
    parts.push(
      `Text extracted from the document's PDF:\n${truncateGrounding(document.extractedText.trim())}`,
    );
  }

  return {
    title: document.title,
    content: parts.filter(Boolean).join("\n\n"),
    summary: document.summary ?? undefined,
    fileName: document.fileName,
    file: document.file,
  };
}

async function* runGeminiAttempt(input: StudyPartnerChainInput) {
  yield* streamGeminiStudyPartnerReply({
    message: input.message,
    history: input.history,
    navigation: input.navigation,
    grounding: input.grounding,
    displayName: input.displayName,
    attachedDocument: input.document
      ? buildGeminiDocumentInput(input.document)
      : undefined,
  }, { checkCompletion: input.checkCompletion });
}

async function* runFallbackAttempt(
  provider: OpenAiCompatibleProvider,
  input: StudyPartnerChainInput,
  grounding: FallbackGrounding,
) {
  // Draft first, then a second pass on the same model that rewrites the
  // draft into house style. The draft is not streamed to the user because
  // the reformat pass is what they should actually see.
  // Fitted to this provider's request cap (#95). The history and the message
  // count against it too, so a long conversation leaves less room for the
  // document — which is why this is measured per call rather than once.
  const fitted = input.document
    ? groundingFor(provider, input.document, grounding, (candidate) =>
        buildFallbackDraftMessages(input, candidate),
      )
    : grounding;
  let draftFinish: string | undefined;
  const draft = await completeChat(
    provider,
    buildFallbackDraftMessages(input, fitted),
    {
      temperature: 0.5,
      maxTokens: 2048,
      ...(input.checkCompletion ? { onFinish: (reason: string) => { draftFinish = reason; } } : {}),
    },
  );
  if (input.checkCompletion && draftFinish === "length") {
    yield draft;
    throw new ChatStreamInterrupted("output-limit");
  }

  let yieldedAny = false;

  try {
    for await (const chunk of streamChat(provider, buildReformatMessages(draft), {
      temperature: 0.2,
      maxTokens: 2048,
      checkCompletion: input.checkCompletion,
    })) {
      if (chunk) {
        yieldedAny = true;
        yield chunk;
      }
    }
  } catch (error) {
    if (yieldedAny) {
      throw error;
    }

    // The draft is still a correct answer; only its formatting is at risk.
    yield draft;
    return;
  }

  if (!yieldedAny) {
    yield draft;
  }
}

type Attempt = {
  provider: AiProvider;
  label: string;
  model: string;
  degradedGrounding: boolean;
  requiresFallbackGrounding: boolean;
  run: () => AsyncGenerator<string, void, void>;
};

function buildAttempts(input: StudyPartnerChainInput, grounding: FallbackGrounding) {
  const attempts: Attempt[] = [];

  if (isGeminiConfigured()) {
    attempts.push({
      provider: AiProvider.GEMINI,
      label: "Gemini",
      model: geminiChatModel,
      // Gemini reads the PDF itself unless the file could not be fetched.
      degradedGrounding: Boolean(input.document?.hasPdfSource && !input.document.file),
      requiresFallbackGrounding: false,
      run: () => runGeminiAttempt(input),
    });
  }

  for (const provider of [getGroqProvider(), getOpenRouterProvider()]) {
    if (!provider) {
      continue;
    }

    attempts.push({
      provider: provider.id,
      label: provider.label,
      model: provider.model,
      degradedGrounding: grounding.kind === "text" ? grounding.degraded : false,
      requiresFallbackGrounding: true,
      run: () => runFallbackAttempt(provider, input, grounding),
    });
  }

  // Sorted, not assembled in order: the preference moves the queue and cannot
  // shorten it. Turning fallback off is the one thing this setting must never
  // be able to do. Only the day's Gemini limit takes an attempt away.
  return attemptsForTurn(attempts, input.preferredProvider, input.document);
}

export async function* streamStudyPartnerReply(
  input: StudyPartnerChainInput,
): AsyncGenerator<StudyPartnerChainEvent, void, void> {
  const grounding = resolveFallbackGrounding(input.document);
  const attempts = await buildAttempts(input, grounding);

  if (attempts.length === 0) {
    throw new Error(
      "No AI provider is configured. Add GEMINI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY.",
    );
  }

  const failures: string[] = [];
  // Kept whole beside the log lines, so the final message can say whether
  // waiting will help (#95).
  const refusals: ProviderFailure[] = [];

  for (const attempt of attempts) {
    if (attempt.requiresFallbackGrounding && grounding.kind === "unavailable") {
      // Every remaining provider is text-only and there is no text, so the
      // chain stops here rather than answering ungrounded.
      if (failures.length > 0) {
        console.error("[study-partner] provider failures:", failures.join(" | "));
      }

      throw new Error(
        buildScannedPdfMessage(grounding.documentTitle, failures.length > 0),
      );
    }

    const iterator = attempt.run()[Symbol.asyncIterator]();
    let yieldedAny = false;

    try {
      // Pull until real text arrives so `meta` is never emitted for an
      // attempt that turns out to be empty and gets retried elsewhere.
      let firstText: string | null = null;

      while (firstText === null) {
        const next = await iterator.next();

        if (next.done) {
          break;
        }

        if (next.value) {
          firstText = next.value;
        }
      }

      if (firstText === null) {
        throw new Error(`${attempt.label} returned an empty reply.`);
      }

      yield {
        type: "meta",
        provider: attempt.provider,
        model: attempt.model,
        degradedGrounding: attempt.degradedGrounding,
      };

      yieldedAny = true;
      yield { type: "chunk", text: firstText };

      while (true) {
        const next = await iterator.next();

        if (next.done) {
          break;
        }

        if (next.value) {
          yield { type: "chunk", text: next.value };
        }
      }

      return;
    } catch (error) {
      if (yieldedAny) {
        // Text is already on the user's screen; switching providers now
        // would splice two different answers together.
        throw error;
      }

      const failure = `${attempt.label}: ${toMessage(error)}`;
      // Logged as it happens, not only on total failure: a provider that
      // quietly drops out is why a reply carries a backup-model badge.
      console.warn(`[study-partner] ${failure} — trying the next provider.`);
      failures.push(failure);
      refusals.push({ label: attempt.label, error });
      await iterator.return?.(undefined);
    }
  }

  console.error("[study-partner] provider failures:", failures.join(" | "));

  throw providerChainError(refusals, "answer this");
}

const maxTitleChars = 48;
const titlePromptReplyChars = 700;

function buildTitlePrompt(message: string, reply: string) {
  return [
    "Write a short title for this conversation, the kind that appears in a chat app's sidebar.",
    "",
    "Rules:",
    // The sidebar ellipsizes past 30 characters, so titles are steered to
    // fit rather than being cut off.
    "- 2 to 5 words, and under 30 characters whenever the topic allows.",
    "- Name the topic, not the interaction. Never start with words like \"User\", \"Question\", or \"Request\".",
    "- No surrounding quotes, no trailing punctuation, no Markdown.",
    "- Write it in the same language the conversation uses.",
    "- Reply with the title alone and nothing else.",
    "",
    `First message:\n${message.trim().slice(0, 700)}`,
    "",
    `Reply given:\n${reply.trim().slice(0, titlePromptReplyChars)}`,
  ].join("\n");
}

function sanitizeTitle(raw: string) {
  const firstLine = raw
    .split("\n")
    .map((line) => line.trim())
    .find(Boolean);

  if (!firstLine) {
    return "";
  }

  const cleaned = firstLine
    .replace(/^#+\s*/, "")
    .replace(/^(title|chat title)\s*[:\-–]\s*/i, "")
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, "")
    .replace(/\*\*/g, "")
    .replace(/\s+/g, " ")
    .replace(/[.。]+$/, "")
    .trim();

  return cleaned.length > maxTitleChars
    ? `${cleaned.slice(0, maxTitleChars).trimEnd()}...`
    : cleaned;
}

/**
 * Names a conversation from its opening exchange, the way ChatGPT does.
 *
 * Deliberately the reverse of the reply chain: Gemini's free tier allows
 * only ~20 requests a day, and naming a chat is a trivial task any small
 * model handles well, so that quota is saved for replies — where Gemini's
 * ability to read the PDF itself is the thing nothing else can replace.
 *
 * Returns null if every provider is unavailable; naming must never be able
 * to fail a message send.
 *
 * `preferredProvider` deliberately does not reach here. The setting is about
 * which model answers the student, and a chat title is not an answer — routing
 * it through Gemini because that is the preference would spend the quota this
 * ordering exists to protect.
 */
export async function generateChatTitle(input: { message: string; reply: string }) {
  const prompt = buildTitlePrompt(input.message, input.reply);

  for (const provider of [getGroqProvider(), getOpenRouterProvider()]) {
    if (!provider) {
      continue;
    }

    try {
      const title = sanitizeTitle(
        await completeChat(provider, [{ role: "user", content: prompt }], {
          temperature: 0.3,
          maxTokens: 64,
        }),
      );

      if (title) {
        return title;
      }
    } catch (error) {
      console.warn(
        `[study-partner] ${provider.label} could not name the chat: ${toMessage(error)}`,
      );
    }
  }

  if (isGeminiConfigured() && !geminiLimit()) {
    try {
      const title = sanitizeTitle(await generateGeminiText(prompt));

      if (title) {
        return title;
      }
    } catch (error) {
      console.warn(`[study-partner] Gemini could not name the chat: ${toMessage(error)}`);
    }
  }

  return null;
}

export async function generateStudyPartnerReply(input: StudyPartnerChainInput) {
  let content = "";
  let provider: AiProvider = AiProvider.GEMINI;
  let model = geminiChatModel;
  let degradedGrounding = false;

  for await (const event of streamStudyPartnerReply(input)) {
    if (event.type === "meta") {
      provider = event.provider;
      model = event.model;
      degradedGrounding = event.degradedGrounding;
    } else {
      content += event.text;
    }
  }

  if (!content.trim()) {
    throw new Error("Study partner returned an empty reply.");
  }

  return { content, provider, model, degradedGrounding };
}
