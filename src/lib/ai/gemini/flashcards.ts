import "server-only";

import { STUDY_MATERIAL_RULE } from "@/src/lib/ai/prompt/study-material";
import { geminiRequestError } from "@/src/lib/ai/provider-errors";
import {
  geminiApiKey,
  geminiFlashcardModel,
  reportGeminiUsage,
  type GeminiUsageMetadata,
} from "@/src/lib/ai/gemini/client";
import {
  MIN_STUDY_SET_ITEMS,
  studySetCountRule,
} from "@/src/features/documents/domain/study-set-size";

// Turning a document into a deck.


type GenerateGeminiFlashcardsInput = {
  title: string;
  content: string;
  summary?: string | undefined;
  count: number;
  file?:
    | {
        name: string;
        mimeType: string;
        dataBase64: string;
      }
    | undefined;
};

function buildFlashcardPrompt(input: GenerateGeminiFlashcardsInput) {
  return [
    "You are generating study flashcards for a student.",
    "Stay grounded in the provided material only.",
    STUDY_MATERIAL_RULE,
    "Return cards that are concise, accurate, and useful for active recall.",
    "Rules:",
    studySetCountRule("flashcards", input.count),
    "- Each card must have a clear prompt and a concise answer.",
    "- Cover definitions, key concepts, important details, and relationships.",
    "- Do not invent facts that are not supported by the source.",
    `Document title: ${input.title}`,
    input.summary?.trim()
      ? `Existing summary for guidance:\n${input.summary.trim()}`
      : "No saved summary is available yet.",
    input.content.trim()
      ? `Document notes or extracted text:\n${input.content.trim()}`
      : "No notes or extracted text were provided.",
    input.file
      ? `An attached PDF named ${input.file.name} is included. Use it as source material alongside any notes.`
      : "Use the provided notes as the source material.",
  ].join("\n\n");
}

export async function generateGeminiFlashcards(
  input: GenerateGeminiFlashcardsInput,
) {
  if (!geminiApiKey) {
    throw new Error(
      "Gemini is not configured. Add GEMINI_API_KEY before generating flashcards.",
    );
  }

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${geminiFlashcardModel}:generateContent?key=${geminiApiKey}`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
      },
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: [
              {
                text: buildFlashcardPrompt(input),
              },
              ...(input.file
                ? [
                    {
                      inlineData: {
                        mimeType: input.file.mimeType,
                        data: input.file.dataBase64,
                      },
                    },
                  ]
                : []),
            ],
          },
        ],
        generationConfig: {
          temperature: 0.4,
          // Thinking would be billed as output and eats into the time limit.
          thinkingConfig: {
            thinkingBudget: 0,
          },
          responseMimeType: "application/json",
          responseJsonSchema: {
            type: "object",
            properties: {
              cards: {
                type: "array",
                minItems: MIN_STUDY_SET_ITEMS,
                maxItems: input.count,
                items: {
                  type: "object",
                  properties: {
                    prompt: {
                      type: "string",
                      description: "The question or recall prompt shown on the front of the flashcard.",
                    },
                    answer: {
                      type: "string",
                      description: "The concise answer shown on the back of the flashcard.",
                    },
                  },
                  required: ["prompt", "answer"],
                },
              },
            },
            required: ["cards"],
          },
        },
      }),
      signal: AbortSignal.timeout(90_000),
    },
  );

  const payload = (await response.json()) as {
    candidates?: Array<{
      content?: {
        parts?: Array<{
          text?: string;
        }>;
      };
    }>;
    usageMetadata?: GeminiUsageMetadata;
    error?: { message?: string; details?: unknown };
  };

  if (!response.ok) {
    throw geminiRequestError(response, payload.error, "Gemini failed to generate flashcards.");
  }

  const text = payload.candidates?.[0]?.content?.parts
    ?.map((part) => part.text ?? "")
    .join("")
    .trim();

  reportGeminiUsage(geminiFlashcardModel, payload.usageMetadata, {
    inputChars: buildFlashcardPrompt(input).length,
    outputChars: text?.length ?? 0,
  });

  if (!text) {
    throw new Error("Gemini returned an empty flashcard response.");
  }

  let parsed: {
    cards?: Array<{
      prompt?: string;
      answer?: string;
    }>;
  };

  try {
    parsed = JSON.parse(text) as typeof parsed;
  } catch {
    throw new Error("Gemini returned invalid flashcard JSON.");
  }

  // The caller checks there are enough, once repeats are gone.
  const cards = (parsed.cards ?? [])
    .map((card) => ({
      prompt: String(card?.prompt ?? "").trim(),
      answer: String(card?.answer ?? "").trim(),
    }))
    .filter((card) => card.prompt && card.answer);

  return {
    cards,
    model: geminiFlashcardModel,
  };
}
