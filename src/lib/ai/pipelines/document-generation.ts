import "server-only";

import { AiProvider, DocumentExtractionStatus } from "@prisma/client";
import {
  buildScannedPdfMessage,
  resolveFallbackGrounding,
  truncateGrounding,
  type AiDocumentContext,
  type FallbackGrounding,
} from "@/src/lib/ai/grounding/fallback";
import { groundingFor } from "@/src/lib/ai/grounding/provider-fit";
import {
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
  MAX_QUIZ_QUESTIONS,
  MIN_QUIZ_QUESTIONS,
  type QuizIntent,
} from "@/src/features/study-partner/domain/quiz-intent";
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
import { toMessage } from "@/src/lib/errors";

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
  run: () => Promise<T>;
};

/**
 * Gemini first, then each text-only provider. Throws only once every
 * provider has failed, or immediately when the document cannot be read
 * without Gemini.
 */
async function runChain<T>(
  attempts: Array<Attempt<T>>,
  grounding: FallbackGrounding,
  /** Completes "No available AI model could …" in the failure message. */
  subject: string,
): Promise<GenerationResult<T>> {
  if (attempts.length === 0) {
    throw new Error(
      "No AI provider is configured. Add GEMINI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY.",
    );
  }

  const failures: ProviderFailure[] = [];
  const logFailures = () =>
    console.error(
      "[generation] provider failures:",
      failures
        .map(({ label, error }) => `${label}: ${toMessage(error)}`)
        .join(" | "),
    );

  for (const attempt of attempts) {
    if (attempt.requiresFallbackGrounding && grounding.kind === "unavailable") {
      if (failures.length > 0) {
        logFailures();
      }

      throw new Error(
        buildScannedPdfMessage(grounding.documentTitle, failures.length > 0),
      );
    }

    try {
      return {
        value: await attempt.run(),
        provider: attempt.provider,
        model: attempt.model,
        degradedGrounding: attempt.degradedGrounding,
      };
    } catch (error) {
      console.warn(
        `[generation] ${attempt.label}: ${toMessage(error)} — trying the next provider.`,
      );
      failures.push({ label: attempt.label, error });
    }
  }

  logFailures();

  // Chosen by cause (#95): "busy, try again" and "too large for every free
  // model, waiting will not help" are different instructions, and the old
  // single sentence gave the first for both.
  throw providerChainError(failures, subject);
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
      run: async () =>
        (
          await generateGeminiSummary({
            title: document.title,
            content: geminiSourceText(document),
            file: document.file
              ? {
                  name: document.fileName || "document.pdf",
                  mimeType: document.file.mimeType,
                  dataBase64: document.file.dataBase64,
                }
              : undefined,
          })
        ).content,
    });
  }

  for (const provider of fallbackProviders()) {
    attempts.push({
      provider: provider.id,
      label: provider.label,
      model: provider.model,
      degradedGrounding: fallbackDegraded(grounding),
      requiresFallbackGrounding: true,
      run: () =>
        completeChat(
          provider,
          buildSummaryMessages(
            document,
            groundingFor(provider, document, grounding, (fitted) =>
              buildSummaryMessages(document, fitted),
            ),
          ),
          { temperature: 0.3, maxTokens: 2048 },
        ),
    });
  }

  // Same ordering the Study Partner uses, from the same helper. A preference
  // honoured in chat but not in a generated summary would read as a bug.
  // The saved summary is not a reading of the document: at the Gemini limit, a
  // scanned PDF's summary would otherwise be replaced by a rewrite of itself.
  return runChain(
    await attemptsForTurn(attempts, preferredProvider, { ...document, summary: null }),
    grounding,
    "summarise this document",
  );
}

// ------------------------------------------------------------- flashcards

const flashcardSchema = {
  type: "object",
  properties: {
    cards: {
      type: "array",
      minItems: 6,
      maxItems: 8,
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

function parseFlashcards(payload: unknown): GeneratedFlashcard[] {
  const cards = (payload as { cards?: Array<{ prompt?: unknown; answer?: unknown }> })?.cards;

  const cleaned = (Array.isArray(cards) ? cards : [])
    .map((card) => ({
      prompt: String(card?.prompt ?? "").trim(),
      answer: String(card?.answer ?? "").trim(),
    }))
    .filter((card) => card.prompt && card.answer);

  if (cleaned.length < 4) {
    throw new Error("The model did not return enough usable flashcards.");
  }

  return cleaned;
}

function buildFlashcardMessages(
  document: AiDocumentContext,
  grounding: FallbackGrounding,
): ChatCompletionMessage[] {
  return [
    {
      role: "system",
      content: [
        "You are generating study flashcards for a student, returned as JSON.",
        "Stay grounded in the provided material only.",
        "",
        "Rules:",
        "- Create 8 cards unless the material is too thin, in which case create 6.",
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
  preferredProvider?: PreferredProvider,
) {
  const grounding = resolveFallbackGrounding(document);
  const attempts: Array<Attempt<GeneratedFlashcard[]>> = [];

  if (isGeminiConfigured()) {
    attempts.push({
      provider: AiProvider.GEMINI,
      label: "Gemini",
      model: geminiFlashcardModel,
      degradedGrounding: geminiDegraded(document),
      requiresFallbackGrounding: false,
      run: async () =>
        (
          await generateGeminiFlashcards({
            title: document.title,
            content: geminiSourceText(document),
            summary: document.summary ?? undefined,
            file: document.file
              ? {
                  name: document.fileName || "document.pdf",
                  mimeType: document.file.mimeType,
                  dataBase64: document.file.dataBase64,
                }
              : undefined,
          })
        ).cards,
    });
  }

  for (const provider of fallbackProviders()) {
    attempts.push({
      provider: provider.id,
      label: provider.label,
      model: provider.structuredModel,
      degradedGrounding: fallbackDegraded(grounding),
      requiresFallbackGrounding: true,
      run: async () =>
        parseFlashcards(
          await completeStructured(
            provider,
            buildFlashcardMessages(
              document,
              groundingFor(
                provider,
                document,
                grounding,
                (fitted) => buildFlashcardMessages(document, fitted),
                flashcardSchema,
              ),
            ),
            { schemaName: "flashcards", schema: flashcardSchema },
          ),
        ),
    });
  }

  // Same ordering the Study Partner uses, from the same helper. A preference
  // honoured in chat but not in a generated summary would read as a bug.
  return runChain(
    await attemptsForTurn(attempts, preferredProvider, document),
    grounding,
    "make flashcards from this document",
  );
}

// ------------------------------------------------------------------ quiz

// Built per request rather than declared once: a student who asked for 8
// questions should have the structured-output schema enforce 8, not leave
// it to the model to remember halfway through the array.
function buildQuizSchema(preferences?: QuizIntent) {
  const questionCount = preferences?.questionCount;

  return {
    type: "object",
    properties: {
      questions: {
        type: "array",
        minItems: questionCount ?? MIN_QUIZ_QUESTIONS,
        maxItems: questionCount ?? MAX_QUIZ_QUESTIONS,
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

function parseQuizQuestions(payload: unknown): GeneratedQuizQuestion[] {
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

  if (cleaned.length < 4) {
    throw new Error("The model did not return enough usable quiz questions.");
  }

  return cleaned;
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
        "",
        "Rules:",
        ...buildQuizRequestRules(preferences),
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

  if (isGeminiConfigured()) {
    attempts.push({
      provider: AiProvider.GEMINI,
      label: "Gemini",
      model: geminiQuizModel,
      degradedGrounding: geminiDegraded(document),
      requiresFallbackGrounding: false,
      run: async () =>
        (
          await generateGeminiQuiz({
            title: document.title,
            content: geminiSourceText(document),
            summary: document.summary ?? undefined,
            preferences,
            file: document.file
              ? {
                  name: document.fileName || "document.pdf",
                  mimeType: document.file.mimeType,
                  dataBase64: document.file.dataBase64,
                }
              : undefined,
          })
        ).questions,
    });
  }

  for (const provider of fallbackProviders()) {
    attempts.push({
      provider: provider.id,
      label: provider.label,
      model: provider.structuredModel,
      degradedGrounding: fallbackDegraded(grounding),
      requiresFallbackGrounding: true,
      run: async () =>
        parseQuizQuestions(
          await completeStructured(
            provider,
            buildQuizMessages(
              document,
              groundingFor(
                provider,
                document,
                grounding,
                (fitted) => buildQuizMessages(document, fitted, preferences),
                buildQuizSchema(preferences),
              ),
              preferences,
            ),
            {
              schemaName: "quiz",
              schema: buildQuizSchema(preferences),
              temperature: 0.3,
            },
          ),
        ),
    });
  }

  // Same ordering the Study Partner uses, from the same helper. A preference
  // honoured in chat but not in a generated summary would read as a bug.
  return runChain(
    await attemptsForTurn(attempts, preferredProvider, document),
    grounding,
    "make a quiz from this document",
  );
}
