// Turning a provider's token ceiling into a character budget before sending.
//
// A token count is only known after the provider has tokenised the request,
// and the point here is to fit *before* it does. So the estimate leans short:
// measured in September 2026, Groq's tokenizer ran 3.96-4.28 characters per
// token on research prose and card packs, and OpenRouter's Nemotron 3.57-3.83.
// Estimating at 3.5 means a prompt budgeted to the limit comes in under it on
// both, with the margin below on top for the text neither sample covered —
// tables, reference-heavy passages, non-English papers.
//
// Distinct from `usage/domain/limits.ts`'s `CHARS_PER_TOKEN` (4): that one
// estimates what a request will *cost*, where an overestimate is harmless.
// This one decides what a request may *contain*, where an underestimate is a
// refusal the student sees.

/** Characters per token, deliberately low so estimates run high. */
export const CONSERVATIVE_CHARS_PER_TOKEN = 3.5;

/** Headroom under a hard limit, for text the estimate reads wrong. */
export const REQUEST_TOKEN_MARGIN = 0.9;

/** Tokens a prompt of this many characters may reach, rounded up. */
export function estimatePromptTokens(chars: number): number {
  return Math.ceil(Math.max(0, chars) / CONSERVATIVE_CHARS_PER_TOKEN);
}

/** The largest prompt, in characters, that should fit under `maxTokens`. */
export function promptCharBudget(maxTokens: number): number {
  return Math.floor(
    Math.max(0, maxTokens) * REQUEST_TOKEN_MARGIN * CONSERVATIVE_CHARS_PER_TOKEN,
  );
}
