import { AiProvider } from "@prisma/client";
import {
  PREFERENCE_DEFAULTS,
  type PreferredProvider,
} from "@/src/features/settings/domain/defaults";

// Who gets asked first, for every chain in the app.
//
// Before this was a student's choice the order was written out twice, once in
// study-partner-chain.ts and once in document-generation.ts, in the same shape
// with near-identical comments. Two copies of an order that is now a stored
// preference would mean "prefer Groq" being honoured in chat and quietly
// ignored in a generated summary, which reads as a bug rather than a scope.

/**
 * The order the chains used before any of this was configurable.
 *
 * Gemini leads because it is the only one that can read an uploaded PDF
 * directly; the other two answer from text extracted at upload time. That is
 * a capability difference, not a ranking, which is why a student may
 * reasonably move it and why `degradedGrounding` exists to say when the
 * difference bit.
 */
const DEFAULT_ORDER: readonly AiProvider[] = [
  AiProvider.GEMINI,
  AiProvider.GROQ,
  AiProvider.OPENROUTER,
];

/**
 * Every provider, with the preferred one first.
 *
 * Returns the whole list, always. That is the point: the preference decides
 * who is asked first and nothing else, so it cannot leave a student with a
 * single provider and no fallback when that one is rate limited. Callers still
 * skip the ones with no API key configured, exactly as they did before.
 */
export function orderedProviders(
  preferred: PreferredProvider = PREFERENCE_DEFAULTS.preferredProvider,
): AiProvider[] {
  const first = DEFAULT_ORDER.find((provider) => provider === preferred);

  if (!first) {
    return [...DEFAULT_ORDER];
  }

  return [first, ...DEFAULT_ORDER.filter((provider) => provider !== first)];
}

/**
 * The same ordering, applied to attempts a chain has already built.
 *
 * Both chains assemble their attempts the same way — the Gemini one if its key
 * is set, then each configured OpenAI-compatible provider — and each attempt
 * already carries the `provider` it belongs to. Sorting afterwards leaves that
 * assembly untouched, so the preference cannot accidentally drop an attempt:
 * whatever went in comes out, only in a different order.
 */
export function orderAttemptsByPreference<T extends { provider: AiProvider }>(
  attempts: T[],
  preferred?: PreferredProvider,
): T[] {
  const order = orderedProviders(preferred);

  return [...attempts].sort(
    (a, b) => order.indexOf(a.provider) - order.indexOf(b.provider),
  );
}
