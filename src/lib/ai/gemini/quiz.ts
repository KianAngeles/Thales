import "server-only";

import { STUDY_MATERIAL_RULE } from "@/src/lib/ai/prompt/study-material";
import { COLLECTION_RULES } from "@/src/lib/ai/grounding/collection-notes";
import { geminiRequestError } from "@/src/lib/ai/provider-errors";
import { MIN_STUDY_SET_ITEMS } from "@/src/features/documents/domain/study-set-size";
import {
  buildQuizRequestRules,
  DEFAULT_CHAT_QUIZ_QUESTIONS,
  type QuizIntent,
} from "@/src/features/study-partner/domain/quiz-intent";
import {
  geminiApiKey,
  geminiQuizModel,
  reportGeminiUsage,
  type GeminiUsageMetadata,
} from "@/src/lib/ai/gemini/client";

// Writing quiz questions from a document or a collection.


type GenerateGeminiQuizInput = {
  title: string;
  content: string;
  summary?: string | undefined;
  /** What the student asked for, when the quiz was requested in words. */
  preferences?: QuizIntent | undefined;
  /** The content is several documents from one collection. */
  isCollection?: boolean | undefined;
  file?:
    | {
        name: string;
        mimeType: string;
        dataBase64: string;
      }
    | undefined;
};

function buildQuizPrompt(input: GenerateGeminiQuizInput) {
  return [
    "You are generating a self-test quiz for a student.",
    "Stay grounded in the provided material only.",
    STUDY_MATERIAL_RULE,
    "Return multiple-choice questions that check understanding, not trivia.",
    "Rules:",
    ...buildQuizRequestRules(input.preferences),
    ...(input.isCollection ? COLLECTION_RULES : []),
    "- Every question must have exactly 4 answer choices.",
    "- Only one choice may be correct.",
    "- Include a concise explanation for why the correct choice is right.",
    "- Avoid trick wording and avoid unsupported facts.",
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

export async function generateGeminiQuiz(input: GenerateGeminiQuizInput) {
  if (!geminiApiKey) {
    throw new Error(
      "Gemini is not configured. Add GEMINI_API_KEY before generating quizzes.",
    );
  }

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${geminiQuizModel}:generateContent?key=${geminiApiKey}`,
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
                text: buildQuizPrompt(input),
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
              questions: {
                type: "array",
                minItems: MIN_STUDY_SET_ITEMS,
                maxItems: input.preferences?.questionCount ?? DEFAULT_CHAT_QUIZ_QUESTIONS,
                items: {
                  type: "object",
                  properties: {
                    prompt: {
                      type: "string",
                    },
                    choices: {
                      type: "array",
                      minItems: 4,
                      maxItems: 4,
                      items: {
                        type: "string",
                      },
                    },
                    correctChoice: {
                      type: "integer",
                      minimum: 0,
                      maximum: 3,
                    },
                    explanation: {
                      type: "string",
                    },
                  },
                  required: [
                    "prompt",
                    "choices",
                    "correctChoice",
                    "explanation",
                  ],
                },
              },
            },
            required: ["questions"],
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
    throw geminiRequestError(response, payload.error, "Gemini failed to generate a quiz.");
  }

  const text = payload.candidates?.[0]?.content?.parts
    ?.map((part) => part.text ?? "")
    .join("")
    .trim();

  reportGeminiUsage(geminiQuizModel, payload.usageMetadata, {
    inputChars: buildQuizPrompt(input).length,
    outputChars: text?.length ?? 0,
  });

  if (!text) {
    throw new Error("Gemini returned an empty quiz response.");
  }

  let parsed: {
    questions?: Array<{
      prompt?: string;
      choices?: string[];
      correctChoice?: number;
      explanation?: string;
    }>;
  };

  try {
    parsed = JSON.parse(text) as typeof parsed;
  } catch {
    throw new Error("Gemini returned invalid quiz JSON.");
  }

  // The caller checks there are enough, once repeats are gone.
  const questions = (parsed.questions ?? [])
    .map((question) => ({
      prompt: String(question?.prompt ?? "").trim(),
      choices: Array.isArray(question?.choices)
        ? question.choices.map((choice) => String(choice ?? "").trim())
        : [],
      correctChoice: Number(question?.correctChoice),
      explanation: String(question?.explanation ?? "").trim(),
    }))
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

  return {
    questions,
    model: geminiQuizModel,
  };
}
