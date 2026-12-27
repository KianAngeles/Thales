import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";
import type { GeminiRefusal } from "@/src/features/usage/domain/gemini-day";

// Whether the turn now running may still use Gemini, and whose turn it is.
//
// Gemini's daily requests are a limit on one provider, not on the app: when
// they are used up, everything that can work from text goes to the next one.
// The meter knows the count, the provider chains need the answer, and the
// request itself has to be counted for a student, so all of it travels the way
// the meter's own accumulator does. A module of its own, because they need
// this and nothing else from the meter.

/** Rejects with the usage-limit error a student sees. */
export type RefuseGemini = (scannedPdf: boolean) => Promise<never>;

/** Whose requests these are, for the count each one makes before it is sent. */
export type GeminiTurn = {
  userId: string;
  /**
   * The work is a PDF only Gemini can read, so it may use the requests kept for
   * those. Set by the chain, through `geminiLimit`, before its first request.
   */
  onlyGemini: boolean;
  /** Used up for ordinary work, but not the requests kept for scanned PDFs. */
  openForScans: boolean;
  /** The usage-limit error for a request refused after the turn began. */
  limitError: (refusal: GeminiRefusal, scannedPdf: boolean) => Promise<Error>;
};

const context = new AsyncLocalStorage<{ refuse: RefuseGemini | null; turn: GeminiTurn | null }>();

/** Runs a turn, with Gemini closed to it when `refuse` is given. */
export function withGeminiLimit<T>(refuse: RefuseGemini | null, work: () => T, turn: GeminiTurn | null = null): T {
  return context.run({ refuse, turn }, work);
}

/**
 * Null while Gemini may be used; otherwise the refusal for work only it can do.
 *
 * Each chain asks before its first request, and says here what the work is:
 * `scannedPdf` also decides which requests its claims may use.
 */
export function geminiLimit(scannedPdf = false): (() => Promise<never>) | null {
  const { refuse = null, turn = null } = context.getStore() ?? {};

  if (turn) {
    turn.onlyGemini = scannedPdf;
  }

  return !refuse || (scannedPdf && turn?.openForScans) ? null : () => refuse(scannedPdf);
}

/** The turn a request to Gemini belongs to. Null outside a metered turn. */
export function geminiTurn(): GeminiTurn | null {
  return context.getStore()?.turn ?? null;
}
