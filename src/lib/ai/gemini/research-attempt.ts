import "server-only";

import { AiProvider } from "@prisma/client";
import { geminiResearchModel } from "@/src/lib/ai/gemini/client";
import { generateGeminiResearchJson } from "@/src/lib/ai/gemini/research";

/**
 * Gemini's place in a Research chain: outline, question coach, synthesis, and
 * the section runs.
 *
 * `model` is the one asked for until `run` has an answer, then the one that
 * gave it. A chain reads it only after `run`, for the answer it keeps.
 */
export function geminiResearchAttempt(request: {
  schema: Record<string, unknown>;
  temperature: number;
  maxOutputTokens: number;
}) {
  const attempt = {
    provider: AiProvider.GEMINI,
    label: "Gemini",
    model: geminiResearchModel,
    // No per-request ceiling worth enforcing: Gemini's context dwarfs anything
    // these can assemble. What it has little of is requests.
    maxRequestTokens: null,
    run: (prompt: string): Promise<unknown> =>
      generateGeminiResearchJson({
        ...request,
        prompt,
        onAnswer: (model) => { attempt.model = model; },
      }),
  };

  return attempt;
}
