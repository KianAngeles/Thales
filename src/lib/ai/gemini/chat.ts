import "server-only";

import { STUDY_MATERIAL_RULE } from "@/src/lib/ai/prompt/study-material";
import { geminiRequestError } from "@/src/lib/ai/provider-errors";
import { ChatStreamInterrupted } from "@/src/lib/ai/chat-stream-interruption";
import { groundingRule } from "@/src/lib/ai/grounding/level";
import { studentNameRule } from "@/src/lib/ai/prompt/student-name";
import { NO_PAGE_NUMBERS_RULE } from "@/src/lib/ai/unchecked-pages";
import type { GroundingLevel } from "@/src/features/settings/domain/defaults";
import {
  geminiApiKey,
  geminiChatModel,
  reportGeminiUsage,
  reportUnfinishedGeminiRequest,
  type GeminiUsageMetadata,
} from "@/src/lib/ai/gemini/client";

// The Study Partner's replies, one-shot and streamed.
//
// The streaming variant is the one the app actually uses; the one-shot is kept
// for the non-streaming fallback path.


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
        /** See `AiDocumentContext.hasOwnRules`. */
        hasOwnRules?: boolean | undefined;
        file?:
          | {
              mimeType: string;
              dataBase64: string;
            }
          | undefined;
      }
    | undefined;
};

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
    ...(input.attachedDocument?.hasOwnRules ? [] : [STUDY_MATERIAL_RULE]),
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
    ...(input.attachedDocument?.hasOwnRules ? [] : [NO_PAGE_NUMBERS_RULE]),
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
    error?: { message?: string; details?: unknown };
  };

  if (!response.ok) {
    throw geminiRequestError(response, payload.error, "Gemini failed to generate a study-partner reply.");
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
  { checkCompletion = false } = {},
): AsyncGenerator<string, void, void> {
  if (!geminiApiKey) {
    throw new Error(
      "Gemini is not configured. Add GEMINI_API_KEY before using study partner chat.",
    );
  }

  // Research chat (`checkCompletion`) counts a request that breaks off.
  const breakOff = (error: unknown): never => {
    if (checkCompletion) reportUnfinishedGeminiRequest(geminiChatModel);
    throw error;
  };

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
  ).catch((error: unknown) => {
    // Sent, but no answer in time. Any other failure here never reached Gemini.
    if (error instanceof DOMException && error.name === "TimeoutError") return breakOff(error);
    throw error;
  });

  if (!response.ok || !response.body) {
    // The body may not be valid JSON; the status still says what happened.
    const payload = (await response.json().catch(() => null)) as { error?: { message?: string; details?: unknown } } | null;

    throw geminiRequestError(response, payload?.error, "Gemini failed to generate a study-partner reply.");
  }

  type StreamChunk = {
    candidates?: Array<{
      finishReason?: string;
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
  let finishReason: string | undefined;

  while (true) {
    const { done, value } = await reader.read().catch(breakOff);

    buffer += done ? decoder.decode() + "\n" : decoder.decode(value, { stream: true });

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
        breakOff(new Error(chunk.error.message));
      }

      // Cumulative rather than per chunk, so the last one wins.
      if (chunk.usageMetadata) {
        usage = chunk.usageMetadata;
      }

      const candidate = chunk.candidates?.[0];
      finishReason = candidate?.finishReason ?? finishReason;
      const text = candidate?.content?.parts
        ?.map((part) => part.text ?? "")
        .join("");

      if (text) {
        sawAnyText = true;
        streamedChars += text.length;
        yield text;
      }
    }
    if (done) break;
  }

  reportGeminiUsage(geminiChatModel, usage, {
    inputChars: buildStudyPartnerPrompt(input).length,
    outputChars: streamedChars,
  });

  if (!sawAnyText) {
    throw new Error("Gemini returned an empty study-partner reply.");
  }
  if (checkCompletion && finishReason === "MAX_TOKENS") throw new ChatStreamInterrupted("output-limit");
  if (checkCompletion && !finishReason) throw new ChatStreamInterrupted("missing-finish");
}
