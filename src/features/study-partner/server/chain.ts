import "server-only";

import { AiProvider, DocumentExtractionStatus } from "@prisma/client";
import { ChatStreamInterrupted } from "@/src/lib/ai/chat-stream-interruption";
import {
  resolveFallbackGrounding,
  truncateGrounding,
  type AiDocumentContext,
  type FallbackGrounding,
} from "@/src/lib/ai/grounding/fallback";
import { groundingFor, tooLargeFor } from "@/src/lib/ai/grounding/provider-fit";
import {
  geminiChatModel,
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
import {
  aiNotSetUp,
  logProviderFailures,
  providerChainError,
  type ProviderFailure,
} from "@/src/lib/ai/provider-errors";
import { isOutOfTime } from "@/src/lib/ai/job-deadline";
import { attemptsForTurn } from "@/src/lib/ai/turn-attempts";
import type {
  GroundingLevel,
  PreferredProvider,
} from "@/src/features/settings/domain/defaults";
import {
  buildFallbackDraftMessages,
  houseStyleRules,
  turnFits,
} from "@/src/features/study-partner/server/draft-prompt";
import { redactDiagnostic, toMessage } from "@/src/lib/errors";

// Gemini answers first because it is the only provider here that can read
// an uploaded PDF directly. Groq and OpenRouter are text-only stand-ins
// for when Gemini is rate limited, and they answer from the extraction
// captured at upload time (see src/lib/pdf/extraction.ts).

/** Kept as a name for the many call sites; the shape is shared with the
 * generation chain, which grounds its providers the same way. */
export type StudyPartnerDocumentContext = AiDocumentContext;

/** The same turn over less material. */
export type SmallerTurn = {
  history: Array<{ role: "USER" | "ASSISTANT"; content: string }>;
  document: StudyPartnerDocumentContext;
};

export type StudyPartnerChainInput<T extends SmallerTurn = SmallerTurn> = {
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
  /** Research chat preserves a usable partial answer when a provider cuts off. */
  checkCompletion?: boolean;
  /**
   * Stream a text-only provider's first answer as it is written, without the
   * second call that rewrites it into house style. Research chat sets it: the
   * rewrite can change the citation labels the reply is stored with.
   */
  skipReformat?: boolean;
  /**
   * Given, this turn's material is never cut to fit. A provider too small for
   * all of it waits until every other has failed, and is then sent the first
   * of these it can carry: largest first. Omitted, a document is cut to fit.
   */
  smaller?: () => readonly T[];
};

export type StudyPartnerChainEvent<T extends SmallerTurn = SmallerTurn> =
  | {
      /**
       * Before the first text. Sent again, with only `model` changed, if the
       * AI names the model that is answering after its text has started.
       */
      type: "meta";
      provider: AiProvider;
      model: string;
      degradedGrounding: boolean;
      /** The one of `smaller` that was sent, when all of it did not fit. */
      sent?: T;
    }
  | { type: "chunk"; text: string };

export function isAnyChatProviderConfigured() {
  return Boolean(isGeminiConfigured() || getGroqProvider() || getOpenRouterProvider());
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
    hasOwnRules: document.hasOwnRules,
  };
}

async function* runGeminiAttempt(input: StudyPartnerChainInput, onModel: (model: string) => void) {
  yield* streamGeminiStudyPartnerReply({
    message: input.message,
    history: input.history,
    navigation: input.navigation,
    grounding: input.grounding,
    attachedDocument: input.document
      ? buildGeminiDocumentInput(input.document)
      : undefined,
  }, { checkCompletion: input.checkCompletion, onModel });
}

async function* runFallbackAttempt(
  provider: OpenAiCompatibleProvider,
  input: StudyPartnerChainInput,
  grounding: FallbackGrounding,
) {
  // Fitted to this provider's request cap (#95). The history and the message
  // count against it too, so a long conversation leaves less room for the
  // document — which is why this is measured per call rather than once.
  const fitted = input.document
    ? groundingFor(provider, input.document, grounding, (candidate) =>
        buildFallbackDraftMessages(input, candidate),
      )
    : grounding;

  if (input.skipReformat) {
    let started = false;
    for await (const chunk of streamChat(provider, buildFallbackDraftMessages(input, fitted), {
      temperature: 0.5,
      maxTokens: 2048,
      checkCompletion: input.checkCompletion,
    })) {
      // Blank space is not an answer yet: a reply of nothing else stays empty,
      // so the chain moves to the next provider.
      const text = started ? chunk : chunk.trimStart();
      if (!text) continue;
      started = true;
      yield text;
    }
    return;
  }

  // Draft first, then a second pass on the same model that rewrites the
  // draft into house style. The draft is not streamed to the user because
  // the reformat pass is what they should actually see.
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

async function* refuse(error: Error): AsyncGenerator<string, void, void> {
  throw error;
}

type Attempt<T> = {
  provider: AiProvider;
  label: string;
  /** The one asked for, until Gemini's answer names the one that gave it. */
  model: string;
  degradedGrounding: boolean;
  requiresFallbackGrounding: boolean;
  /** Too small for the whole turn, so it goes after every provider that is not. */
  tooSmall?: boolean;
  sent?: T | undefined;
  run: () => AsyncGenerator<string, void, void>;
};

async function buildAttempts<T extends SmallerTurn>(
  input: StudyPartnerChainInput<T>,
  grounding: FallbackGrounding,
) {
  const attempts: Attempt<T>[] = [];

  if (isGeminiConfigured()) {
    const gemini: Attempt<T> = {
      provider: AiProvider.GEMINI,
      label: "Gemini",
      model: geminiChatModel,
      // Gemini reads the PDF itself unless the file could not be fetched.
      degradedGrounding: Boolean(input.document?.hasPdfSource && !input.document.file),
      requiresFallbackGrounding: false,
      run: () => runGeminiAttempt(input, (model) => { gemini.model = model; }),
    };
    attempts.push(gemini);
  }

  for (const provider of [getGroqProvider(), getOpenRouterProvider()]) {
    if (!provider) {
      continue;
    }

    const tooSmall = input.smaller !== undefined && !turnFits(provider, input);
    const sent = tooSmall
      ? input.smaller?.().find((turn) => turnFits(provider, { ...input, ...turn }))
      : undefined;

    attempts.push({
      tooSmall,
      sent,
      provider: provider.id,
      label: provider.label,
      model: provider.model,
      degradedGrounding: grounding.kind === "text" ? grounding.degraded : false,
      requiresFallbackGrounding: true,
      run: () => {
        if (sent) {
          return runFallbackAttempt(provider, { ...input, ...sent }, resolveFallbackGrounding(sent.document));
        }

        return tooSmall
          ? refuse(tooLargeFor(provider, "this question's papers"))
          : runFallbackAttempt(provider, input, grounding);
      },
    });
  }

  // Sorted, not assembled in order: the preference moves the queue and cannot
  // shorten it. Turning fallback off is the one thing this setting must never
  // be able to do. Only the day's Gemini limit takes an attempt away.
  const ordered = await attemptsForTurn(attempts, input.preferredProvider, input.document);

  return [...ordered.filter((attempt) => !attempt.tooSmall), ...ordered.filter((attempt) => attempt.tooSmall)];
}

export async function* streamStudyPartnerReply<T extends SmallerTurn>(
  input: StudyPartnerChainInput<T>,
): AsyncGenerator<StudyPartnerChainEvent<T>, void, void> {
  const grounding = resolveFallbackGrounding(input.document);
  const attempts = await buildAttempts(input, grounding);

  if (attempts.length === 0) {
    throw aiNotSetUp("study-partner");
  }

  const failures: ProviderFailure[] = [];

  for (const attempt of attempts) {
    if (attempt.requiresFallbackGrounding && grounding.kind === "unavailable") {
      // Every AI left works from text and there is none. Gemini goes first for
      // such a PDF, so its failure is the reason, or its key is missing.
      if (failures.length > 0) {
        break;
      }

      throw aiNotSetUp("study-partner", "GEMINI_API_KEY");
    }

    const iterator = attempt.run()[Symbol.asyncIterator]();
    let yieldedAny = false;
    let announced = attempt.model;
    const meta = (): StudyPartnerChainEvent<T> => ({
      type: "meta",
      provider: attempt.provider,
      model: attempt.model,
      degradedGrounding: attempt.degradedGrounding,
      ...(attempt.sent ? { sent: attempt.sent } : {}),
    });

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

      announced = attempt.model;
      yield meta();

      yieldedAny = true;
      yield { type: "chunk", text: firstText };

      while (true) {
        const next = await iterator.next();

        if (attempt.model !== announced) {
          announced = attempt.model;
          yield meta();
        }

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
        // The last chunk can name the model and end the reply in an error.
        if (attempt.model !== announced) {
          yield meta();
        }

        // Text is already on the user's screen; switching providers now
        // would splice two different answers together.
        throw error;
      }

      if (isOutOfTime(error)) throw error;

      // Logged as it happens, not only on total failure: a provider that
      // quietly drops out is why a reply carries a backup-model badge.
      console.warn(`[study-partner] ${attempt.label}: ${redactDiagnostic(toMessage(error))} — trying the next provider.`);
      failures.push({ label: attempt.label, error });
      await iterator.return?.(undefined);
    }
  }

  logProviderFailures("study-partner", failures);

  throw providerChainError(failures);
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
