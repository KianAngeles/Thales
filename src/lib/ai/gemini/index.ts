import "server-only";

import { env } from "@/src/lib/config/env";

import { AiProvider } from "@prisma/client";
import {
  buildQuizRequestRules,
  type QuizIntent,
} from "@/src/features/study-partner/domain/quiz-intent";
import { groundingRule } from "@/src/lib/ai/grounding/level";
import { studentNameRule } from "@/src/lib/ai/prompt/student-name";
import type { GroundingLevel } from "@/src/features/settings/domain/defaults";
import { recordProviderUsage } from "@/src/features/usage/server/meter";

const geminiApiKey = env.geminiApiKey?.trim();
export const geminiSummaryModel =
  env.geminiSummaryModel?.trim() || "gemini-2.5-flash";
export const geminiFlashcardModel =
  env.geminiFlashcardModel?.trim() || "gemini-2.5-flash";
export const geminiQuizModel =
  env.geminiQuizModel?.trim() || "gemini-2.5-flash";
export const geminiChatModel =
  env.geminiChatModel?.trim() || "gemini-2.5-flash";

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
  /** What the student asked for, when the quiz was requested in words. */
  preferences?: QuizIntent | undefined;
  file?:
    | {
        name: string;
        mimeType: string;
        dataBase64: string;
      }
    | undefined;
};

type GenerateGeminiStudyPartnerReplyInput = {
  message: string;
  history: Array<{
    role: "USER" | "ASSISTANT";
    content: string;
  }>;
  /** App pages and the student's library, so replies can link to them. */
  navigation?: string | undefined;
  /** How far this student lets a reply stray from the attached document. */
  grounding?: GroundingLevel | undefined;
  /** What the student asked to be called. Undefined when they have not said. */
  displayName?: string | null | undefined;
  attachedDocument?:
    | {
        title: string;
        content: string;
        summary?: string | undefined;
        fileName?: string | null | undefined;
        file?:
          | {
              mimeType: string;
              dataBase64: string;
            }
          | undefined;
      }
    | undefined;
};

// Gemini reports what a call actually cost here, on both the one-shot and
// the streamed endpoints. It used to be dropped on the floor by the
// response types below, which is why nothing in the app could see its own
// token consumption.
type GeminiUsageMetadata = {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  // Billed like output even though it never reaches the reader. Every call
  // here sets thinkingBudget to 0, so it should be absent — counted anyway
  // so raising that budget later cannot quietly go unmetered.
  thoughtsTokenCount?: number;
};

function reportGeminiUsage(
  model: string,
  usage: GeminiUsageMetadata | undefined,
  fallback: { inputChars: number; outputChars: number },
) {
  const inputTokens = usage?.promptTokenCount;
  const outputTokens = usage?.candidatesTokenCount;
  const measured =
    typeof inputTokens === "number" && typeof outputTokens === "number";

  recordProviderUsage({
    provider: AiProvider.GEMINI,
    model,
    inputTokens: measured
      ? inputTokens
      : Math.ceil(fallback.inputChars / 4),
    outputTokens: measured
      ? outputTokens + (usage?.thoughtsTokenCount ?? 0)
      : Math.ceil(fallback.outputChars / 4),
    measured,
  });
}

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
    ...buildQuizRequestRules(input.preferences),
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

function buildStudyPartnerPrompt(input: GenerateGeminiStudyPartnerReplyInput) {
  const transcript = input.history.length
    ? input.history
        .map((message) => `${message.role}: ${message.content.trim()}`)
        .join("\n\n")
    : "No prior messages in this conversation.";

  const documentContext = input.attachedDocument
    ? [
        `Attached document title: ${input.attachedDocument.title}`,
        input.attachedDocument.summary?.trim()
          ? `Saved summary:\n${input.attachedDocument.summary.trim()}`
          : "No saved summary is attached to this document yet.",
        input.attachedDocument.content.trim()
          ? `Document notes or extracted text:\n${input.attachedDocument.content.trim()}`
          : "No manual notes or extracted text are saved on this document.",
        input.attachedDocument.fileName
          ? `An attached PDF source named ${input.attachedDocument.fileName} is also included.`
          : "No PDF source is attached to this document.",
      ].join("\n\n")
    : "No document is attached. Answer in general study-partner mode and do not imply a source document is being used.";

  const nameRule = studentNameRule(input.displayName);

  return [
    "You are Thales Study Partner, an AI study assistant inside a document-centered workspace.",
    "Be clear, practical, and academically grounded.",
    "Rules:",
    "- If a document is attached, stay grounded in that document and say when the answer is not supported by the attached material.",
    "- If no document is attached, answer in general study mode and do not claim document grounding.",
    // The student's own choice about how far a reply may stray. Stated only
    // when a document is attached; with nothing attached it would be an
    // instruction about a source that does not exist.
    ...(input.attachedDocument ? [groundingRule(input.grounding)] : []),
    // Unlike grounding, this holds whether or not a document is attached.
    ...(nameRule ? [nameRule] : []),
    "- Prefer organized, readable responses over long unstructured paragraphs.",
    "- Use bullets or short sections when it improves clarity.",
    "- Do not invent citations or pretend you read a document when one is not attached.",
    "Formatting (your reply is rendered as Markdown, so use it deliberately, not decoratively):",
    "- Use **bold** only for key terms or the specific answer to the question, not whole sentences.",
    "- Use bullet or numbered lists for enumerations of 3 or more items; keep short answers as plain prose.",
    "- Use ### headings only when the answer genuinely has multiple distinct sections; never use a heading for a short answer.",
    "- Use a fenced code block only for actual code, commands, or formulas, never for regular prose.",
    "- Avoid nesting lists more than one level deep.",
    documentContext,
    ...(input.navigation ? [input.navigation] : []),
    `Conversation so far:\n${transcript}`,
    `Latest user message:\n${input.message.trim()}`,
  ].join("\n\n");
}

/** Minimal single-shot text call, for short side tasks like naming a chat. */
export async function generateGeminiText(
  prompt: string,
  options: { temperature?: number; maxOutputTokens?: number } = {},
) {
  if (!geminiApiKey) {
    throw new Error("Gemini is not configured.");
  }

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${geminiChatModel}:generateContent?key=${geminiApiKey}`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
      },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: options.temperature ?? 0.3,
          maxOutputTokens: options.maxOutputTokens ?? 64,
          thinkingConfig: {
            thinkingBudget: 0,
          },
        },
      }),
      signal: AbortSignal.timeout(20_000),
    },
  );

  const payload = (await response.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    usageMetadata?: GeminiUsageMetadata;
    error?: { message?: string };
  };

  if (!response.ok) {
    throw new Error(payload.error?.message || "Gemini request failed.");
  }

  const text = payload.candidates?.[0]?.content?.parts
    ?.map((part) => part.text ?? "")
    .join("")
    .trim();

  reportGeminiUsage(geminiChatModel, payload.usageMetadata, {
    inputChars: prompt.length,
    outputChars: text?.length ?? 0,
  });

  if (!text) {
    throw new Error("Gemini returned an empty response.");
  }

  return text;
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
    usageMetadata?: GeminiUsageMetadata;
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

  reportGeminiUsage(geminiSummaryModel, payload.usageMetadata, {
    inputChars: buildSummaryPrompt(input).length,
    outputChars: text?.length ?? 0,
  });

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
    usageMetadata?: GeminiUsageMetadata;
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
                maxItems: 10,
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
    usageMetadata?: GeminiUsageMetadata;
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

export async function generateGeminiStudyPartnerReply(
  input: GenerateGeminiStudyPartnerReplyInput,
) {
  if (!geminiApiKey) {
    throw new Error(
      "Gemini is not configured. Add GEMINI_API_KEY before using study partner chat.",
    );
  }

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${geminiChatModel}:generateContent?key=${geminiApiKey}`,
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
                text: buildStudyPartnerPrompt(input),
              },
              ...(input.attachedDocument?.file
                ? [
                    {
                      inlineData: {
                        mimeType: input.attachedDocument.file.mimeType,
                        data: input.attachedDocument.file.dataBase64,
                      },
                    },
                  ]
                : []),
            ],
          },
        ],
        generationConfig: {
          temperature: 0.5,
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
    usageMetadata?: GeminiUsageMetadata;
    error?: {
      message?: string;
    };
  };

  if (!response.ok) {
    throw new Error(
      payload.error?.message || "Gemini failed to generate a study-partner reply.",
    );
  }

  const text = payload.candidates?.[0]?.content?.parts
    ?.map((part) => part.text ?? "")
    .join("")
    .trim();

  reportGeminiUsage(geminiChatModel, payload.usageMetadata, {
    inputChars: buildStudyPartnerPrompt(input).length,
    outputChars: text?.length ?? 0,
  });

  if (!text) {
    throw new Error("Gemini returned an empty study-partner reply.");
  }

  return {
    content: text,
    model: geminiChatModel,
  };
}

export async function* streamGeminiStudyPartnerReply(
  input: GenerateGeminiStudyPartnerReplyInput,
): AsyncGenerator<string, void, void> {
  if (!geminiApiKey) {
    throw new Error(
      "Gemini is not configured. Add GEMINI_API_KEY before using study partner chat.",
    );
  }

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${geminiChatModel}:streamGenerateContent?alt=sse&key=${geminiApiKey}`,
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
                text: buildStudyPartnerPrompt(input),
              },
              ...(input.attachedDocument?.file
                ? [
                    {
                      inlineData: {
                        mimeType: input.attachedDocument.file.mimeType,
                        data: input.attachedDocument.file.dataBase64,
                      },
                    },
                  ]
                : []),
            ],
          },
        ],
        generationConfig: {
          temperature: 0.5,
          thinkingConfig: {
            thinkingBudget: 0,
          },
        },
      }),
      signal: AbortSignal.timeout(60_000),
    },
  );

  if (!response.ok || !response.body) {
    let message = "Gemini failed to generate a study-partner reply.";

    try {
      const payload = (await response.json()) as { error?: { message?: string } };
      message = payload.error?.message || message;
    } catch {
      // Response body wasn't valid JSON; fall back to the default message.
    }

    throw new Error(message);
  }

  type StreamChunk = {
    candidates?: Array<{
      content?: {
        parts?: Array<{
          text?: string;
        }>;
      };
    }>;
    usageMetadata?: GeminiUsageMetadata;
    error?: {
      message?: string;
    };
  };

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let sawAnyText = false;
  let streamedChars = 0;
  let usage: GeminiUsageMetadata | undefined;

  while (true) {
    const { done, value } = await reader.read();

    if (done) {
      break;
    }

    buffer += decoder.decode(value, { stream: true });

    let newlineIndex = buffer.indexOf("\n");

    while (newlineIndex !== -1) {
      const line = buffer.slice(0, newlineIndex).trim();
      buffer = buffer.slice(newlineIndex + 1);
      newlineIndex = buffer.indexOf("\n");

      if (!line.startsWith("data:")) {
        continue;
      }

      const jsonText = line.slice(5).trim();

      if (!jsonText || jsonText === "[DONE]") {
        continue;
      }

      let chunk: StreamChunk;

      try {
        chunk = JSON.parse(jsonText) as StreamChunk;
      } catch {
        continue;
      }

      if (chunk.error?.message) {
        throw new Error(chunk.error.message);
      }

      // Cumulative rather than per chunk, so the last one wins.
      if (chunk.usageMetadata) {
        usage = chunk.usageMetadata;
      }

      const text = chunk.candidates?.[0]?.content?.parts
        ?.map((part) => part.text ?? "")
        .join("");

      if (text) {
        sawAnyText = true;
        streamedChars += text.length;
        yield text;
      }
    }
  }

  reportGeminiUsage(geminiChatModel, usage, {
    inputChars: buildStudyPartnerPrompt(input).length,
    outputChars: streamedChars,
  });

  if (!sawAnyText) {
    throw new Error("Gemini returned an empty study-partner reply.");
  }
}
