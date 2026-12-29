import "server-only";

import { STUDY_MATERIAL_RULE } from "@/src/lib/ai/prompt/study-material";
import { AiProvider, DocumentExtractionStatus } from "@prisma/client";
import {
  resolveFallbackGrounding,
  truncateGrounding,
  type AiDocumentContext,
  type FallbackGrounding,
} from "@/src/lib/ai/grounding/fallback";
import { COLLECTION_RULES } from "@/src/lib/ai/grounding/collection-notes";
import { groundingFor } from "@/src/lib/ai/grounding/provider-fit";
import {
  aiNotSetUp,
  logProviderFailures,
  providerChainError,
  type ProviderFailure,
} from "@/src/lib/ai/provider-errors";
import {
  completeChat,
  completeStructured,
  getGroqProvider,
  getOpenRouterProvider,
  type ChatCompletionMessage,
  type OpenAiCompatibleProvider,
} from "@/src/lib/ai/providers/index";
import {
  buildQuizRequestRules,
  DEFAULT_CHAT_QUIZ_QUESTIONS,
  type QuizIntent,
} from "@/src/features/study-partner/domain/quiz-intent";
import {
  MIN_STUDY_SET_ITEMS,
  studySetCountRule,
  type StudySetKind,
} from "@/src/features/documents/domain/study-set-size";
import { studySetOutputTokens } from "@/src/features/usage/domain/estimates";
import { isOutOfTime } from "@/src/lib/ai/job-deadline";
import { attemptsForTurn } from "@/src/lib/ai/turn-attempts";
import type { PreferredProvider } from "@/src/features/settings/domain/defaults";
import {
  geminiFlashcardModel,
  geminiQuizModel,
  geminiSummaryModel,
  isGeminiConfigured,
} from "@/src/lib/ai/gemini/client";
import { generateGeminiFlashcards } from "@/src/lib/ai/gemini/flashcards";
import { generateGeminiQuiz } from "@/src/lib/ai/gemini/quiz";
import { generateGeminiSummary } from "@/src/lib/ai/gemini/summary";
import { redactDiagnostic, toMessage } from "@/src/lib/errors";

// Saved study material follows the same chain as chat: Gemini reads the raw
// PDF, and the text-only providers work from the extraction captured at
// upload. It matters more here than in chat, because a summary or a quiz is
// stored and studied later rather than scrolling away.

export type GeneratedFlashcard = { prompt: string; answer: string };

export type GeneratedQuizQuestion = {
  prompt: string;
  choices: string[];
  correctChoice: number;
  explanation: string;
};

export type GenerationResult<T> = {
  value: T;
  provider: AiProvider;
  model: string;
  degradedGrounding: boolean;
};

type Attempt<T> = {
  provider: AiProvider;
  label: string;
  model: string;
  degradedGrounding: boolean;
  requiresFallbackGrounding: boolean;
  /** Names the model only when the answer itself did. */
  run: () => Promise<{ value: T; model?: string }>;
};

/**
 * Gemini first, then each text-only provider. Throws only once every
 * provider has failed, or immediately when the document cannot be read
 * without Gemini.
 */
async function runChain<T>(
  attempts: Array<Attempt<T>>,
  grounding: FallbackGrounding,
): Promise<GenerationResult<T>> {
  if (attempts.length === 0) {
    throw aiNotSetUp("generation");
  }

  const failures: ProviderFailure[] = [];

  for (const attempt of attempts) {
    if (attempt.requiresFallbackGrounding && grounding.kind === "unavailable") {
      // Every AI left works from text and there is none. Gemini goes first for
      // such a PDF, so its failure is the reason, or its key is missing.
      if (failures.length > 0) {
        break;
      }

      throw aiNotSetUp("generation", "GEMINI_API_KEY");
    }

    try {
      const { value, model } = await attempt.run();

      return {
        value,
        provider: attempt.provider,
        model: model ?? attempt.model,
        degradedGrounding: attempt.degradedGrounding,
      };
    } catch (error) {
      if (isOutOfTime(error)) throw error;

      console.warn(
        `[generation] ${attempt.label}: ${redactDiagnostic(toMessage(error))} — trying the next provider.`,
      );
      failures.push({ label: attempt.label, error });
    }
  }

  logProviderFailures("generation", failures);

  throw providerChainError(failures);
}

function geminiDegraded(document: AiDocumentContext) {
  return Boolean(document.hasPdfSource && !document.file);
}

function geminiSourceText(document: AiDocumentContext) {
  const parts = [document.notes.trim()];

  // Gemini normally reads the PDF itself; the extraction is its grounding
  // only when the file could not be fetched.
  if (
    !document.file &&
    document.extractionStatus === DocumentExtractionStatus.READY &&
    document.extractedText.trim()
  ) {
    parts.push(truncateGrounding(document.extractedText.trim()));
  }

  return parts.filter(Boolean).join("\n\n");
}

function fallbackProviders() {
  return [getGroqProvider(), getOpenRouterProvider()].filter(
    (provider): provider is OpenAiCompatibleProvider => provider !== null,
  );
}

function groundingText(grounding: FallbackGrounding) {
  return grounding.kind === "text" ? grounding.text : "";
}

function fallbackDegraded(grounding: FallbackGrounding) {
  return grounding.kind === "text" ? grounding.degraded : false;
}

// ---------------------------------------------------------------- summary

const summaryStructure = [
  "Write the summary in plain text using exactly these sections, each on its own line as a heading:",
  "Overview",
  "Key Points",
  "Important Details",
  "Potential Review Questions",
  "",
  "Rules:",
  "- Keep it concise but useful for revision.",
  "- Use bullet points under Key Points, Important Details, and Potential Review Questions.",
  "- If the material is incomplete, say what is missing instead of inventing facts.",
].join("\n");

function buildSummaryMessages(
  document: AiDocumentContext,
  grounding: FallbackGrounding,
): ChatCompletionMessage[] {
  return [
    {
      role: "system",
      content: [
        "You are generating a study summary for a student.",
        "Stay grounded in the provided material only.",
        STUDY_MATERIAL_RULE,
        "",
        summaryStructure,
      ].join("\n"),
    },
    {
      role: "user",
      content: [
        `Document title: ${document.title}`,
        "",
        groundingText(grounding) || "No source material was provided.",
      ].join("\n"),
    },
  ];
}

export async function generateSummaryWithFallback(
  document: AiDocumentContext,
  preferredProvider?: PreferredProvider,
) {
  const grounding = resolveFallbackGrounding(document);
  const attempts: Array<Attempt<string>> = [];

  if (isGeminiConfigured()) {
    attempts.push({
      provider: AiProvider.GEMINI,
      label: "Gemini",
      model: geminiSummaryModel,
      degradedGrounding: geminiDegraded(document),
      requiresFallbackGrounding: false,
      run: async () => {
        const { content, model } = await generateGeminiSummary({
          title: document.title,
          content: geminiSourceText(document),
          file: document.file
            ? {
                name: document.fileName || "document.pdf",
                mimeType: document.file.mimeType,
                dataBase64: document.file.dataBase64,
              }
            : undefined,
        });

        return { value: content, model };
      },
    });
  }

  for (const provider of fallbackProviders()) {
    attempts.push({
      provider: provider.id,
      label: provider.label,
      model: provider.model,
      degradedGrounding: fallbackDegraded(grounding),
      requiresFallbackGrounding: true,
      run: async () => ({
        value: await completeChat(
          provider,
          buildSummaryMessages(
            document,
            groundingFor(provider, document, grounding, (fitted) =>
              buildSummaryMessages(document, fitted),
            ),
          ),
          { temperature: 0.3, maxTokens: 2048 },
        ),
      }),
    });
  }

  // Same ordering the Study Partner uses, from the same helper. A preference
  // honoured in chat but not in a generated summary would read as a bug.
  // The saved summary is not a reading of the document: with Gemini out, a
  // scanned PDF's summary would otherwise be replaced by a rewrite of itself.
  const unsummarised = { ...document, summary: null };
  const withoutSummary = resolveFallbackGrounding(unsummarised);

  return runChain(
    await attemptsForTurn(attempts, preferredProvider, unsummarised),
    withoutSummary.kind === "unavailable" ? withoutSummary : grounding,
  );
}

// ------------------------------------------------------ cards and questions

/** Longer than other calls: 30 items are a long answer for a free model. */
const studySetTimeoutMs = 90_000;

/** What a fallback needs to be asked for a whole set and to have it read. */
function studySetOptions(kind: StudySetKind, count: number) {
  return {
    // Half as much again as the estimate, so a wordy set is not cut off.
    maxTokens: Math.max(4096, Math.ceil(studySetOutputTokens(kind, count) * 1.5)),
    timeoutMs: studySetTimeoutMs,
    recoverRejected: true,
  };
}

/**
 * What two prompts are compared by. Only what cannot change the question is
 * ignored: a symbol often does, as in C and C#, or 10² and 102.
 */
function promptKey(prompt: string) {
  return (
    prompt
      // Not NFKC, which turns 10² into 102.
      .normalize("NFC")
      .toLowerCase()
      // Curly apostrophes, and the non-breaking hyphen Groq writes.
      .replace(/[‘’ʼ]/g, "'")
      .replace(/[\u2010\u2011]/g, "-")
      .replace(/["“”„‟«»‹›「」『』〝〞＂]/g, "")
      // Single quotes around a word, not an apostrophe or a prime.
      .replace(/(?<![\p{L}\p{N}])'(.+?)'(?![\p{L}\p{N}])/gu, "$1")
      // CJK writing puts no space after its punctuation.
      .replace(/[。｡、､，；？]/g, "")
      // Elsewhere only where it ends a word, which leaves 3.5 and ?. alone.
      .replace(/(?<![\s.,;:?…．：])[.,;:?…．：]+(?=$|[\s)\]}）】!！])/g, "")
      .replace(/\s+/g, " ")
      .trim()
  );
}

/**
 * Drops a repeated prompt, then keeps the first `count`.
 */
export function cleanStudyItems<T extends { prompt: string }>(items: T[], count: number): T[] {
  const seen = new Set<string>();

  return items
    .filter((item) => {
      const key = promptKey(item.prompt);
      const repeated = seen.has(key);
      seen.add(key);
      return !repeated;
    })
    .slice(0, count);
}

/** The minimum is checked after cleaning: repeats are not usable items. */
function usableItems<T extends { prompt: string }>(items: T[], count: number, failure: string) {
  const kept = cleanStudyItems(items, count);

  if (kept.length < MIN_STUDY_SET_ITEMS) {
    throw new Error(failure);
  }

  return kept;
}

// ------------------------------------------------------------- flashcards

function buildFlashcardSchema(count: number) {
  return {
    type: "object",
    properties: {
      cards: {
        type: "array",
        minItems: MIN_STUDY_SET_ITEMS,
        maxItems: count,
        items: {
          type: "object",
          properties: {
            prompt: { type: "string" },
            answer: { type: "string" },
          },
          required: ["prompt", "answer"],
          additionalProperties: false,
        },
      },
    },
    required: ["cards"],
    additionalProperties: false,
  } as const;
}

function parseFlashcards(payload: unknown, count: number): GeneratedFlashcard[] {
  const cards = (payload as { cards?: Array<{ prompt?: unknown; answer?: unknown }> })?.cards;

  const cleaned = (Array.isArray(cards) ? cards : [])
    .map((card) => ({
      prompt: String(card?.prompt ?? "").trim(),
      answer: String(card?.answer ?? "").trim(),
    }))
    .filter((card) => card.prompt && card.answer);

  return usableItems(cleaned, count, "The model did not return enough usable flashcards.");
}

function buildFlashcardMessages(
  document: AiDocumentContext,
  grounding: FallbackGrounding,
  count: number,
): ChatCompletionMessage[] {
  return [
    {
      role: "system",
      content: [
        "You are generating study flashcards for a student, returned as JSON.",
        "Stay grounded in the provided material only.",
        STUDY_MATERIAL_RULE,
        "",
        "Rules:",
        studySetCountRule("flashcards", count),
        "- Each card needs a clear prompt and a concise answer.",
        "- Cover definitions, key concepts, important details, and relationships.",
        "- Never invent facts the source does not support.",
      ].join("\n"),
    },
    {
      role: "user",
      content: [
        `Document title: ${document.title}`,
        "",
        groundingText(grounding) || "No source material was provided.",
      ].join("\n"),
    },
  ];
}

export async function generateFlashcardsWithFallback(
  document: AiDocumentContext,
  count: number,
  preferredProvider?: PreferredProvider,
) {
  const grounding = resolveFallbackGrounding(document);
  const attempts: Array<Attempt<GeneratedFlashcard[]>> = [];
  const schema = buildFlashcardSchema(count);

  if (isGeminiConfigured()) {
    attempts.push({
      provider: AiProvider.GEMINI,
      label: "Gemini",
      model: geminiFlashcardModel,
      degradedGrounding: geminiDegraded(document),
      requiresFallbackGrounding: false,
      run: async () => {
        const { cards, model } = await generateGeminiFlashcards({
          title: document.title,
          content: geminiSourceText(document),
          summary: document.summary ?? undefined,
          count,
          file: document.file
            ? {
                name: document.fileName || "document.pdf",
                mimeType: document.file.mimeType,
                dataBase64: document.file.dataBase64,
              }
            : undefined,
        });

        return { value: usableItems(cards, count, "Gemini did not return enough usable flashcards."), model };
      },
    });
  }

  for (const provider of fallbackProviders()) {
    attempts.push({
      provider: provider.id,
      label: provider.label,
      model: provider.structuredModel,
      degradedGrounding: fallbackDegraded(grounding),
      requiresFallbackGrounding: true,
      run: async () => ({
        value: parseFlashcards(
          await completeStructured(
            provider,
            buildFlashcardMessages(
              document,
              groundingFor(
                provider,
                document,
                grounding,
                (fitted) => buildFlashcardMessages(document, fitted, count),
                schema,
              ),
              count,
            ),
            { schemaName: "flashcards", schema, ...studySetOptions("flashcards", count) },
          ),
          count,
        ),
      }),
    });
  }

  // Same ordering the Study Partner uses, from the same helper. A preference
  // honoured in chat but not in a generated summary would read as a bug.
  return runChain(
    await attemptsForTurn(attempts, preferredProvider, document),
    grounding,
  );
}

// ------------------------------------------------------------------ quiz

// Built per request rather than declared once: the schema caps the set at what
// was asked for, rather than leaving it to the model to remember halfway
// through the array.
function buildQuizSchema(count: number) {
  return {
    type: "object",
    properties: {
      questions: {
        type: "array",
        minItems: MIN_STUDY_SET_ITEMS,
        maxItems: count,
        items: {
          type: "object",
          properties: {
            prompt: { type: "string" },
            choices: {
              type: "array",
              minItems: 4,
              maxItems: 4,
              items: { type: "string" },
            },
            correctChoice: { type: "integer", minimum: 0, maximum: 3 },
            explanation: { type: "string" },
          },
          required: ["prompt", "choices", "correctChoice", "explanation"],
          additionalProperties: false,
        },
      },
    },
    required: ["questions"],
    additionalProperties: false,
  } as const;
}

function parseQuizQuestions(payload: unknown, count: number): GeneratedQuizQuestion[] {
  const questions = (payload as { questions?: unknown[] })?.questions;

  const cleaned = (Array.isArray(questions) ? questions : [])
    .map((entry) => {
      const question = entry as {
        prompt?: unknown;
        choices?: unknown;
        correctChoice?: unknown;
        explanation?: unknown;
      };

      return {
        prompt: String(question?.prompt ?? "").trim(),
        choices: Array.isArray(question?.choices)
          ? question.choices.map((choice) => String(choice ?? "").trim())
          : [],
        correctChoice: Number(question?.correctChoice),
        explanation: String(question?.explanation ?? "").trim(),
      };
    })
    .filter(
      (question) =>
        question.prompt &&
        question.explanation &&
        question.choices.length === 4 &&
        question.choices.every(Boolean) &&
        Number.isInteger(question.correctChoice) &&
        question.correctChoice >= 0 &&
        question.correctChoice < 4,
    );

  return usableItems(cleaned, count, "The model did not return enough usable quiz questions.");
}

function buildQuizMessages(
  document: AiDocumentContext,
  grounding: FallbackGrounding,
  preferences?: QuizIntent,
): ChatCompletionMessage[] {
  return [
    {
      role: "system",
      content: [
        "You are generating a self-test quiz for a student, returned as JSON.",
        "Stay grounded in the provided material only.",
        STUDY_MATERIAL_RULE,
        "",
        "Rules:",
        ...buildQuizRequestRules(preferences),
        ...(document.collection ? COLLECTION_RULES : []),
        "- Every question needs exactly 4 answer choices and only one correct answer.",
        "- correctChoice is the zero-based index of the correct choice. Getting this",
        "  right matters more than anything else: a wrong index teaches the student",
        "  something false. Re-check each one against its choices before answering.",
        "- Explain concisely why the correct choice is right.",
        "- Test understanding rather than trivia, and avoid trick wording.",
      ].join("\n"),
    },
    {
      role: "user",
      content: [
        `Document title: ${document.title}`,
        "",
        groundingText(grounding) || "No source material was provided.",
      ].join("\n"),
    },
  ];
}

/**
 * @param preferences What the student asked for in words, when the quiz was
 * requested through chat rather than the document page's button. Every
 * provider is given the same requirements, so which one answers cannot
 * change how many questions come back.
 */
export async function generateQuizWithFallback(
  document: AiDocumentContext,
  preferences?: QuizIntent,
  preferredProvider?: PreferredProvider,
) {
  const grounding = resolveFallbackGrounding(document);
  const attempts: Array<Attempt<GeneratedQuizQuestion[]>> = [];
  const count = preferences?.questionCount ?? DEFAULT_CHAT_QUIZ_QUESTIONS;
  const schema = buildQuizSchema(count);

  if (isGeminiConfigured()) {
    attempts.push({
      provider: AiProvider.GEMINI,
      label: "Gemini",
      model: geminiQuizModel,
      degradedGrounding: geminiDegraded(document),
      requiresFallbackGrounding: false,
      run: async () => {
        const { questions, model } = await generateGeminiQuiz({
          title: document.title,
          content: geminiSourceText(document),
          summary: document.summary ?? undefined,
          preferences,
          isCollection: Boolean(document.collection),
          file: document.file
            ? {
                name: document.fileName || "document.pdf",
                mimeType: document.file.mimeType,
                dataBase64: document.file.dataBase64,
              }
            : undefined,
        });

        return { value: usableItems(questions, count, "Gemini did not return enough usable quiz questions."), model };
      },
    });
  }

  for (const provider of fallbackProviders()) {
    attempts.push({
      provider: provider.id,
      label: provider.label,
      model: provider.structuredModel,
      degradedGrounding: fallbackDegraded(grounding),
      requiresFallbackGrounding: true,
      run: async () => ({
        value: parseQuizQuestions(
          await completeStructured(
            provider,
            buildQuizMessages(
              document,
              groundingFor(
                provider,
                document,
                grounding,
                (fitted) => buildQuizMessages(document, fitted, preferences),
                schema,
              ),
              preferences,
            ),
            {
              schemaName: "quiz",
              schema,
              temperature: 0.3,
              ...studySetOptions("quiz", count),
            },
          ),
          count,
        ),
      }),
    });
  }

  // Same ordering the Study Partner uses, from the same helper. A preference
  // honoured in chat but not in a generated summary would read as a bug.
  return runChain(
    await attemptsForTurn(attempts, preferredProvider, document),
    grounding,
  );
}
