const geminiApiKey = process.env.GEMINI_API_KEY?.trim();
export const geminiSummaryModel =
  process.env.GEMINI_SUMMARY_MODEL?.trim() || "gemini-2.5-flash";
export const geminiFlashcardModel =
  process.env.GEMINI_FLASHCARD_MODEL?.trim() || "gemini-2.5-flash";
export const geminiQuizModel =
  process.env.GEMINI_QUIZ_MODEL?.trim() || "gemini-2.5-flash";

type GenerateGeminiSummaryInput = {
  title: string;
  content: string;
  file?:
    | {
        name: string;
        mimeType: string;
        dataBase64: string;
      }
    | undefined;
};

type GenerateGeminiFlashcardsInput = {
  title: string;
  content: string;
  summary?: string | undefined;
  file?:
    | {
        name: string;
        mimeType: string;
        dataBase64: string;
      }
    | undefined;
};

type GenerateGeminiQuizInput = {
  title: string;
  content: string;
  summary?: string | undefined;
  file?:
    | {
        name: string;
        mimeType: string;
        dataBase64: string;
      }
    | undefined;
};

export function isGeminiConfigured() {
  return Boolean(geminiApiKey);
}

function buildSummaryPrompt(input: GenerateGeminiSummaryInput) {
  return [
    "You are generating a study summary for a student.",
    "Stay grounded in the provided material only.",
    "Write in plain text using exactly these sections:",
    "Overview",
    "Key Points",
    "Important Details",
    "Potential Review Questions",
    "Rules:",
    "- Keep the summary concise but useful for review.",
    "- Use bullet points under Key Points, Important Details, and Potential Review Questions.",
    "- If the material is incomplete, say what is missing instead of inventing facts.",
    `Document title: ${input.title}`,
    input.content.trim()
      ? `Additional notes or extracted text:\n${input.content.trim()}`
      : "No additional notes were provided.",
    input.file
      ? `The attached PDF source is named ${input.file.name}. Summarize the PDF and incorporate any useful context from the notes.`
      : "Use the provided text as the full source material.",
  ].join("\n\n");
}

function buildFlashcardPrompt(input: GenerateGeminiFlashcardsInput) {
  return [
    "You are generating study flashcards for a student.",
    "Stay grounded in the provided material only.",
    "Return cards that are concise, accurate, and useful for active recall.",
    "Rules:",
    "- Create 8 flashcards unless the material is too thin, in which case return 6.",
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

function buildQuizPrompt(input: GenerateGeminiQuizInput) {
  return [
    "You are generating a self-test quiz for a student.",
    "Stay grounded in the provided material only.",
    "Return multiple-choice questions that check understanding, not trivia.",
    "Rules:",
    "- Create 6 questions unless the material is too thin, in which case return 4.",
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

export async function generateGeminiSummary(
  input: GenerateGeminiSummaryInput,
) {
  if (!geminiApiKey) {
    throw new Error(
      "Gemini is not configured. Add GEMINI_API_KEY before generating summaries.",
    );
  }

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${geminiSummaryModel}:generateContent?key=${geminiApiKey}`,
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
                text: buildSummaryPrompt(input),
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
          temperature: 0.3,
        },
      }),
      signal: AbortSignal.timeout(60_000),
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
    error?: {
      message?: string;
    };
  };

  if (!response.ok) {
    throw new Error(
      payload.error?.message || "Gemini failed to generate a summary.",
    );
  }

  const text = payload.candidates?.[0]?.content?.parts
    ?.map((part) => part.text ?? "")
    .join("")
    .trim();

  if (!text) {
    throw new Error("Gemini returned an empty summary.");
  }

  return {
    content: text,
    model: geminiSummaryModel,
  };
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
          responseMimeType: "application/json",
          responseJsonSchema: {
            type: "object",
            properties: {
              cards: {
                type: "array",
                minItems: 6,
                maxItems: 8,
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
      signal: AbortSignal.timeout(60_000),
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
    error?: {
      message?: string;
    };
  };

  if (!response.ok) {
    throw new Error(
      payload.error?.message || "Gemini failed to generate flashcards.",
    );
  }

  const text = payload.candidates?.[0]?.content?.parts
    ?.map((part) => part.text ?? "")
    .join("")
    .trim();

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

  const cards = (parsed.cards ?? [])
    .map((card) => ({
      prompt: String(card.prompt ?? "").trim(),
      answer: String(card.answer ?? "").trim(),
    }))
    .filter((card) => card.prompt && card.answer);

  if (cards.length < 4) {
    throw new Error("Gemini did not return enough usable flashcards.");
  }

  return {
    cards,
    model: geminiFlashcardModel,
  };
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
          responseMimeType: "application/json",
          responseJsonSchema: {
            type: "object",
            properties: {
              questions: {
                type: "array",
                minItems: 4,
                maxItems: 6,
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
      signal: AbortSignal.timeout(60_000),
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
    error?: {
      message?: string;
    };
  };

  if (!response.ok) {
    throw new Error(payload.error?.message || "Gemini failed to generate a quiz.");
  }

  const text = payload.candidates?.[0]?.content?.parts
    ?.map((part) => part.text ?? "")
    .join("")
    .trim();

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

  const questions = (parsed.questions ?? [])
    .map((question) => ({
      prompt: String(question.prompt ?? "").trim(),
      choices: Array.isArray(question.choices)
        ? question.choices.map((choice) => String(choice ?? "").trim())
        : [],
      correctChoice: Number(question.correctChoice),
      explanation: String(question.explanation ?? "").trim(),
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

  if (questions.length < 4) {
    throw new Error("Gemini did not return enough usable quiz questions.");
  }

  return {
    questions,
    model: geminiQuizModel,
  };
}
