import { ChatReplyProvider, DocumentExtractionStatus } from "@prisma/client";
import {
  geminiChatModel,
  generateGeminiText,
  isGeminiConfigured,
  streamGeminiStudyPartnerReply,
} from "@/app/_lib/gemini";
import {
  completeChat,
  getGroqProvider,
  getOpenRouterProvider,
  streamChat,
  type ChatCompletionMessage,
  type OpenAiCompatibleProvider,
} from "@/app/_lib/ai/providers";

// Gemini answers first because it is the only provider here that can read
// an uploaded PDF directly. Groq and OpenRouter are text-only stand-ins
// for when Gemini is rate limited, and they answer from the extraction
// captured at upload time (see app/_lib/pdf-extraction.ts).

const maxFallbackGroundingChars = 80_000;

export type StudyPartnerDocumentContext = {
  title: string;
  notes: string;
  summary?: string | null;
  fileName?: string | null;
  /** The document has a PDF behind it, whether or not we hold its bytes. */
  hasPdfSource: boolean;
  /** Raw PDF bytes, only ever sent to Gemini. */
  file?: { mimeType: string; dataBase64: string } | undefined;
  extractionStatus: DocumentExtractionStatus;
  extractedText: string;
};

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
};

export type StudyPartnerChainEvent =
  | {
      type: "meta";
      provider: ChatReplyProvider;
      model: string;
      degradedGrounding: boolean;
    }
  | { type: "chunk"; text: string };

export function isAnyChatProviderConfigured() {
  return Boolean(isGeminiConfigured() || getGroqProvider() || getOpenRouterProvider());
}

function truncateGrounding(text: string) {
  if (text.length <= maxFallbackGroundingChars) {
    return text;
  }

  return `${text.slice(0, maxFallbackGroundingChars)}\n\n[Document text truncated here because it exceeds the length this model can read.]`;
}

type FallbackGrounding =
  | { kind: "none" }
  | { kind: "text"; text: string; degraded: boolean }
  | { kind: "unavailable"; documentTitle: string };

// Decides what a text-only provider is actually allowed to claim it read.
function resolveFallbackGrounding(
  document: StudyPartnerDocumentContext | undefined,
): FallbackGrounding {
  if (!document) {
    return { kind: "none" };
  }

  const extraction =
    document.extractionStatus === DocumentExtractionStatus.READY
      ? document.extractedText.trim()
      : "";
  const notes = document.notes.trim();
  const summary = document.summary?.trim() ?? "";

  if (!extraction && !notes && !summary) {
    // Nothing readable survives without the raw file. Refusing here is the
    // point: answering anyway would look grounded while being invented.
    return document.hasPdfSource
      ? { kind: "unavailable", documentTitle: document.title }
      : { kind: "none" };
  }

  const sections = [`Document title: ${document.title}`];

  if (summary) {
    sections.push(`Saved summary of the document:\n${summary}`);
  }

  if (notes) {
    sections.push(`Saved notes on the document:\n${notes}`);
  }

  if (extraction) {
    sections.push(
      `Text extracted from the document's PDF, with headings and tables preserved:\n${extraction}`,
    );
  }

  return {
    kind: "text",
    text: truncateGrounding(sections.join("\n\n")),
    degraded: document.hasPdfSource,
  };
}

// The raw provider error is deliberately kept out of this message and
// logged instead: a student reading it needs to know what to do next, not
// what Gemini's API returned.
function buildScannedPdfMessage(documentTitle: string, geminiWasTried: boolean) {
  return [
    `"${documentTitle}" appears to be scanned or image-only, so no text could be extracted from it.`,
    geminiWasTried
      ? "Gemini is the only model here that can read that PDF directly, and it is unavailable right now."
      : "Gemini is the only model here that can read that PDF directly, and it is not configured.",
    "Try again in a few minutes, or upload a text-based version of the PDF.",
  ].join(" ");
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
  const systemLines = [
    "You are Thales Study Partner, an AI study assistant inside a document-centered workspace.",
    "Be clear, practical, and academically grounded.",
    "",
    "Rules:",
    "- If document material is provided below, stay grounded in it and say plainly when the answer is not supported by that material.",
    "- If no document material is provided, answer in general study mode and do not claim to have read a document.",
    "- Never invent citations or facts.",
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
    attachedDocument: input.document
      ? buildGeminiDocumentInput(input.document)
      : undefined,
  });
}

async function* runFallbackAttempt(
  provider: OpenAiCompatibleProvider,
  input: StudyPartnerChainInput,
  grounding: FallbackGrounding,
) {
  // Draft first, then a second pass on the same model that rewrites the
  // draft into house style. The draft is not streamed to the user because
  // the reformat pass is what they should actually see.
  const draft = await completeChat(
    provider,
    buildFallbackDraftMessages(input, grounding),
    { temperature: 0.5, maxTokens: 2048 },
  );

  let yieldedAny = false;

  try {
    for await (const chunk of streamChat(provider, buildReformatMessages(draft), {
      temperature: 0.2,
      maxTokens: 2048,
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
  provider: ChatReplyProvider;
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
      provider: ChatReplyProvider.GEMINI,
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

  return attempts;
}

function toMessage(error: unknown) {
  return error instanceof Error && error.message
    ? error.message
    : "the request failed";
}

export async function* streamStudyPartnerReply(
  input: StudyPartnerChainInput,
): AsyncGenerator<StudyPartnerChainEvent, void, void> {
  const grounding = resolveFallbackGrounding(input.document);
  const attempts = buildAttempts(input, grounding);

  if (attempts.length === 0) {
    throw new Error(
      "No AI provider is configured. Add GEMINI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY.",
    );
  }

  const failures: string[] = [];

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
      await iterator.return?.(undefined);
    }
  }

  console.error("[study-partner] provider failures:", failures.join(" | "));

  throw new Error(
    "Every available AI model failed to answer. They may all be rate limited right now — try again in a few minutes.",
  );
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

  if (isGeminiConfigured()) {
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
  let provider: ChatReplyProvider = ChatReplyProvider.GEMINI;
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
