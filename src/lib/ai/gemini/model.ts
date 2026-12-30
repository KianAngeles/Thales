// What depends on which Gemini model is asked: the settings to send, and the
// name to save. Kept in one place because each GEMINI_*_MODEL can be set by
// hand, and a setting meant for one generation is refused or ignored by another.

/** For every feature, unless its own GEMINI_*_MODEL is set. */
export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

/**
 * - `older`: a Gemini whose version is below 3.
 * - `newer`: any other Gemini, and aliases such as `gemini-flash-latest`, which
 *   Google points at its newest.
 * - `unknown`: not named like a Gemini, so nothing is known about it.
 */
function generationOf(model: string): "older" | "newer" | "unknown" {
  if (!/^gemini-/i.test(model)) {
    return "unknown";
  }

  // The first number in the name: 2.5 in `gemini-2.5-flash-preview-09-2025`.
  const version = /-(\d+)(?:\.\d+)?(?=-|$)/.exec(model)?.[1];

  return version !== undefined && Number(version) < 3 ? "older" : "newer";
}

/**
 * The `generationConfig` for this model, from the settings an older one takes.
 *
 * Gemini 3 ignores a temperature, and Google asks to leave it out. It takes a
 * thinking level instead of a budget, and "minimal" is the lowest: thinking
 * can't be turned off, and comes out of `maxOutputTokens`. An older model
 * refuses a level, so it keeps what it was always sent. An unknown one gets
 * neither: each is optional, and a wrong one would refuse every request.
 */
export function geminiGenerationConfig(
  model: string,
  { temperature, thinkingBudget, ...rest }: {
    temperature: number;
    /** 0 where thinking is turned off. Left out, the older model decides. */
    thinkingBudget?: 0;
    maxOutputTokens?: number;
    responseMimeType?: string;
    responseJsonSchema?: Record<string, unknown>;
  },
) {
  switch (generationOf(model)) {
    case "older":
      return {
        temperature,
        ...(thinkingBudget === undefined ? {} : { thinkingConfig: { thinkingBudget } }),
        ...rest,
      };
    case "newer":
      return { thinkingConfig: { thinkingLevel: "minimal" }, ...rest };
    case "unknown":
      return rest;
  }
}

/**
 * The model that really answered, from `modelVersion` in Google's answer: it
 * may answer for a retired model with another. Null when Google doesn't say,
 * or says something that isn't a model's name; the one asked for is then used.
 */
export function readAnsweredModel(modelVersion: unknown): string | null {
  const name = typeof modelVersion === "string" ? modelVersion.trim().replace(/^models\//, "") : "";

  return /^[a-z0-9][a-z0-9._-]{0,79}$/i.test(name) ? name : null;
}
