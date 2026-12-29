import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";

// How long one AI job may take. The host stops a request after 300 seconds
// (`maxDuration`), without a word to the student and in the middle of whatever
// it was doing. So a job stops itself first, with time left to save or to say so.
//
// The meter sets it for every turn, and it travels the way the meter's own
// count does, so nothing that asks an AI can forget it.

/** The whole job: every AI it asks, one after another, and every retry. */
export const JOB_LIMIT_MS = 240_000;

/** With less than this left, no new request is worth starting. */
export const MIN_REQUEST_MS = 15_000;

export const OUT_OF_TIME =
  "That took too long, so it was stopped. You weren't charged. Try again in a moment.";

/**
 * The job's own time is up, which is not a failure of the AI that was asked.
 * Nobody else is asked, nothing is retried, and the turn is free.
 */
export class JobOutOfTimeError extends Error {
  /** A request had been sent when the time ran out. */
  readonly sent: boolean;

  constructor({ sent = false } = {}) {
    super(OUT_OF_TIME);
    this.name = "JobOutOfTimeError";
    this.sent = sent;
  }
}

export function isOutOfTime(error: unknown): error is JobOutOfTimeError {
  return error instanceof JobOutOfTimeError;
}

const context = new AsyncLocalStorage<number>();

/** When a job that began then must end. Throws when it is too late to begin. */
export function deadlineFrom(startedAt: number): number {
  const deadline = startedAt + JOB_LIMIT_MS;

  if (deadline - Date.now() < MIN_REQUEST_MS) {
    throw new JobOutOfTimeError();
  }

  return deadline;
}

export function withDeadline<T>(deadline: number, work: () => T): T {
  return context.run(deadline, work);
}

/** What is left of the job. Endless outside one. */
function timeLeft() {
  return (context.getStore() ?? Infinity) - Date.now();
}

/** Every request asks this before it is sent. */
export function requireTimeForRequest() {
  if (timeLeft() < MIN_REQUEST_MS) {
    throw new JobOutOfTimeError();
  }
}

/**
 * The signal for one request: its own timeout, or what is left of the job when
 * that is less. It covers the whole answer, not only the wait for its start.
 */
export function requestSignal(timeoutMs: number): AbortSignal {
  requireTimeForRequest();
  const left = timeLeft();

  // Another request could still follow, so this is only one slow AI.
  if (timeoutMs + MIN_REQUEST_MS <= left) {
    return AbortSignal.timeout(timeoutMs);
  }

  const controller = new AbortController();
  // `fetch` rejects with the reason, and so does whoever is reading the answer.
  // Not cleared when the answer is in: this never learns of that, aborting a
  // finished request does nothing, and `unref` lets the process end.
  const timer = setTimeout(
    () => controller.abort(new JobOutOfTimeError({ sent: true })),
    Math.min(timeoutMs, left),
  );
  timer.unref();

  return controller.signal;
}
