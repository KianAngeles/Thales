import type { NextCardResult } from "@/src/features/research/actions/source-cards";

// The "generate all missing cards" loop, apart from React.
//
// The server writes one card per call and says what to do next; this decides
// what that means over a whole batch — carry on, wait out a limit, move past a
// source that cannot be carded, or stop. Kept free of React and timers so the
// pacing can be tested with a fake clock: the failure it exists to prevent is
// a free-tier limit ending a batch that would have finished a minute later.

/**
 * How many times one source may be told to wait before the batch gives up.
 *
 * Groq's per-minute window reopens within a minute, so an ordinary card waits
 * once or twice. Six waits in a row on one source means the limit is not
 * reopening — a daily cap, or a provider that is down — and the student is
 * better told than left watching a countdown restart.
 */
export const MAX_WAITS_PER_SOURCE = 6;

/** A backstop against a server that never says done. Far above the 50 cap. */
const MAX_STEPS = 500;

export type BatchProgress = {
  phase: "running" | "waiting" | "finished";
  completed: number;
  /** Of the completed cards, how many were built from part of their paper. */
  partialReads: number;
  /** Sources passed over, and why, in the order it happened. */
  skipped: Array<{ title: string; message: string }>;
  /** The source being worked on, or waited on. */
  currentTitle?: string;
  /** Seconds left in the current wait. */
  waitSeconds?: number;
  /** Why the providers asked for the wait. */
  waitReason?: string;
  /** Why the batch ended early. Absent when it simply finished. */
  stoppedReason?: string;
  /** Set when the credits ran out, or one card now costs more than was shown. */
  stoppedKind?: "out-of-credits" | "price-changed";
  /** What one card costs now, when the price changed. */
  newCardCredits?: number;
  /** True when the student pressed Stop. */
  cancelled?: boolean;
};

export async function runCardBatch(deps: {
  /** The server action, bound to the project. */
  generateNext: (skipSourceIds: string[]) => Promise<NextCardResult>;
  sleep: (ms: number) => Promise<void>;
  onProgress: (progress: BatchProgress) => void;
  shouldStop: () => boolean;
}): Promise<BatchProgress> {
  const skipIds: string[] = [];
  const progress: BatchProgress = {
    phase: "running",
    completed: 0,
    partialReads: 0,
    skipped: [],
  };

  let waitingOn: string | null = null;
  let waits = 0;

  const emit = (patch: Partial<BatchProgress>) => {
    Object.assign(progress, patch);
    deps.onProgress({ ...progress, skipped: [...progress.skipped] });
  };

  const finish = (patch: Partial<BatchProgress> = {}) => {
    emit({
      phase: "finished",
      currentTitle: undefined,
      waitSeconds: undefined,
      waitReason: undefined,
      ...patch,
    });

    return { ...progress, skipped: [...progress.skipped] };
  };

  emit({ phase: "running" });

  for (let step = 0; step < MAX_STEPS; step += 1) {
    if (deps.shouldStop()) {
      return finish({ cancelled: true });
    }

    let result: NextCardResult;

    try {
      result = await deps.generateNext([...skipIds]);
    } catch {
      // A dropped connection or a server error outside the action's own
      // handling. What finished is saved; say where it stopped.
      return finish({
        stoppedReason:
          "The connection to the server was lost. Cards finished before that are saved — run it again to carry on.",
      });
    }

    switch (result.status) {
      case "done":
        return finish();

      case "stopped":
        return finish({
          stoppedReason: result.message,
          ...(result.reason ? { stoppedKind: result.reason } : {}),
          ...(result.reason === "price-changed" ? { newCardCredits: result.quote } : {}),
        });

      case "saved":
        waitingOn = null;
        waits = 0;
        emit({
          phase: "running",
          completed: progress.completed + 1,
          partialReads: progress.partialReads + (result.partialRead ? 1 : 0),
          currentTitle: undefined,
          waitSeconds: undefined,
          waitReason: undefined,
        });
        break;

      case "skipped":
        waitingOn = null;
        waits = 0;
        skipIds.push(result.sourceId);
        emit({
          phase: "running",
          skipped: [...progress.skipped, { title: result.title, message: result.message }],
          currentTitle: undefined,
          waitSeconds: undefined,
          waitReason: undefined,
        });
        break;

      case "wait": {
        waits = waitingOn === result.sourceId ? waits + 1 : 1;
        waitingOn = result.sourceId;

        if (waits > MAX_WAITS_PER_SOURCE) {
          return finish({ stoppedReason: result.message });
        }

        for (let left = Math.max(1, result.retryAfterSeconds); left > 0; left -= 1) {
          if (deps.shouldStop()) {
            return finish({ cancelled: true });
          }

          emit({
            phase: "waiting",
            currentTitle: result.title,
            waitSeconds: left,
            waitReason: result.message,
          });

          await deps.sleep(1_000);
        }

        emit({ phase: "running", waitSeconds: undefined, waitReason: undefined });
        break;
      }
    }
  }

  return finish({
    stoppedReason: "The batch ran longer than any project could need, so it was stopped.",
  });
}
