import "server-only";

import { STUDY_MATERIAL_RULE } from "@/src/lib/ai/prompt/study-material";
import { geminiGenerationConfig, readAnsweredModel } from "@/src/lib/ai/gemini/model";
import { sendToGemini } from "@/src/lib/ai/gemini/request";
import {
  geminiApiKey,
  geminiSummaryModel,
  reportGeminiUsage,
  type GeminiUsageMetadata,
} from "@/src/lib/ai/gemini/client";

// Writing a study summary of one document.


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

function buildSummaryPrompt(input: GenerateGeminiSummaryInput) {
  return [
    "You are generating a study summary for a student.",
    "Stay grounded in the provided material only.",
    STUDY_MATERIAL_RULE,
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

export async function generateGeminiSummary(
  input: GenerateGeminiSummaryInput,
) {
  if (!geminiApiKey) {
    throw new Error(
      "Gemini is not configured. Add GEMINI_API_KEY before generating summaries.",
    );
  }

  const response = await sendToGemini({
    model: geminiSummaryModel,
    timeoutMs: 60_000,
    failure: "Gemini failed to generate a summary.",
    body: {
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
      generationConfig: geminiGenerationConfig(geminiSummaryModel, {
        temperature: 0.3,
      }),
    },
  });

  const payload = (await response.json()) as {
    candidates?: Array<{
      content?: {
        parts?: Array<{
          text?: string;
        }>;
      };
    }>;
    usageMetadata?: GeminiUsageMetadata;
    modelVersion?: unknown;
  };

  const text = payload.candidates?.[0]?.content?.parts
    ?.map((part) => part.text ?? "")
    .join("")
    .trim();

  const model = readAnsweredModel(payload.modelVersion) ?? geminiSummaryModel;

  reportGeminiUsage(model, payload.usageMetadata, {
    inputChars: buildSummaryPrompt(input).length,
    outputChars: text?.length ?? 0,
  });

  if (!text) {
    throw new Error("Gemini returned an empty summary.");
  }

  return {
    content: text,
    model,
  };
}
