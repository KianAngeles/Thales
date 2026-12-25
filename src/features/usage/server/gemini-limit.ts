import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";

// Whether the turn now running may still use Gemini.
//
// Gemini's daily requests are a limit on one provider, not on the app: when
// they are used up, everything that can work from text goes to the next one.
// The meter knows the count and the provider chains need the answer, so it
// travels the way the meter's own accumulator does. A module of its own,
// because the chains need this and nothing else from the meter.

/** Rejects with the usage-limit error a student sees. */
export type RefuseGemini = () => Promise<never>;

const context = new AsyncLocalStorage<RefuseGemini | null>();

/** Runs a turn, with Gemini closed to it when `refuse` is given. */
export function withGeminiLimit<T>(refuse: RefuseGemini | null, work: () => T): T {
  return context.run(refuse, work);
}

/** Null while Gemini may be used; otherwise the refusal for work only it can do. */
export function geminiLimit(): RefuseGemini | null {
  return context.getStore() ?? null;
}
