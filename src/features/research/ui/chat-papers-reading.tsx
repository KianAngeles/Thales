"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  generateNextMissingCardAction,
  planMissingCardsAction,
  type BatchCardFormState,
} from "@/src/features/research/actions/source-cards";
import { creditShortage } from "@/src/features/documents/domain/study-set-size";
import { formatAssistCost, formatCredits } from "@/src/features/research/domain/assist-mode";
import { runCardBatch, type BatchProgress } from "@/src/features/research/ui/card-batch-runner";
import { startReading, stopReading } from "@/src/features/research/ui/card-reading-store";
import { Button } from "@/src/ui/button";
import { Spinner } from "@/src/ui/spinner";

// The reading step under a papers card. Nothing paid runs until "Read papers"
// is pressed, and the quote (from the live plan) is on screen before that.

type Plan = NonNullable<BatchCardFormState["plan"]>;
type View = "collapsed" | "quote" | "running";

export type ChatPapersReadingProps = {
  projectId: string;
  /** The added papers to read, and nothing else. */
  sourceIds: string[];
  /** True right after adding; false after a reload, where it starts collapsed. */
  startOpen: boolean;
  onRunningChange?: (running: boolean) => void;
  /** The quote arrived, or could not be worked out. */
  onQuoteSettled?: () => void;
};

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function ChatPapersReading({ projectId, sourceIds, startOpen, onRunningChange, onQuoteSettled }: ChatPapersReadingProps) {
  const [view, setView] = useState<View>(startOpen ? "quote" : "collapsed");
  const [token, setToken] = useState(startOpen ? 1 : 0);
  const [state, setState] = useState<BatchCardFormState | null>(null);
  const [progress, setProgress] = useState<BatchProgress | null>(null);
  const [total, setTotal] = useState(0);
  const stopRequested = useRef(false);
  const shortageId = useId();
  const plan: Plan | undefined = state?.plan;

  useEffect(() => {
    stopRequested.current = false;
    return () => { stopRequested.current = true; };
  }, []);

  useEffect(() => {
    if (token === 0) return;
    let current = true;
    const settle = (next: BatchCardFormState) => {
      if (!current) return;
      setState(next);
      onQuoteSettled?.();
    };
    const formData = new FormData();
    formData.set("projectId", projectId);
    for (const id of sourceIds) formData.append("onlySourceIds", id);
    // Asked a tick later, so an effect that is torn down at once (StrictMode runs
    // each one twice) asks nothing. Server actions run one at a time: a first
    // request whose answer is thrown away would hold back the one that counts.
    const timer = window.setTimeout(() => {
      planMissingCardsAction({}, formData)
        .then(settle, () => settle({ message: "Couldn't work out the cost. Try again." }));
    }, 0);
    return () => { current = false; window.clearTimeout(timer); };
    // The ids are fixed for this mount; the parent remounts when they change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  function openQuote() {
    setState(null);
    setProgress(null);
    setView("quote");
    setToken((value) => value + 1);
  }

  async function start(agreed: Plan) {
    setTotal(agreed.count);
    stopRequested.current = false;
    setView("running");
    onRunningChange?.(true);
    // While it runs, other cards (a section card) show these papers as reading.
    startReading(sourceIds);
    try {
      await runCardBatch({
        // Only the papers that were counted, each at the price that was shown.
        generateNext: (skip) => generateNextMissingCardAction(projectId, skip, agreed.sourceIds, agreed.cardCredits),
        sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        onProgress: setProgress,
        shouldStop: () => stopRequested.current,
      });
    } finally {
      stopReading(sourceIds);
      onRunningChange?.(false);
    }
  }

  // Enough for one paper is enough to start: what is read is kept.
  const shortage = plan && plan.cardCredits > plan.remainingCredits
    ? creditShortage(plan.count * plan.cardCredits, plan.remainingCredits) : null;
  const finished = progress?.phase === "finished";
  const count = sourceIds.length;
  // Once the plan is known, only papers with readable full text count, so say how many.
  const unreadLine = plan && plan.count !== count ? `${plan.count} ready to read.` : `${count} not read yet.`;

  if (view === "collapsed") {
    return (
      <p className="flex flex-wrap items-center gap-x-2 px-3.5 py-2 text-meta text-muted">
        {startOpen
          ? `Added ${count} ${count === 1 ? "paper" : "papers"}. ${unreadLine}`
          : `${count} ${count === 1 ? "paper" : "papers"} in this list not read yet.`}
        <Button type="button" variant="ghost" size="sm" className="min-h-11 underline" onClick={openQuote}>Read them</Button>
      </p>
    );
  }

  if (view === "quote") {
    return (
      <div className="flex flex-col gap-2 px-3.5 py-2.5 text-ui text-muted" aria-live="polite">
        {!state ? (
          <p className="flex items-center gap-2"><Spinner className="size-4 animate-spin" />Checking what reading costs…</p>
        ) : plan ? (
          <>
            <p>{`Read the ${plan.count} new ${plan.count === 1 ? "paper" : "papers"} so I can answer from ${plan.count === 1 ? "it" : "them"}? Uses ${formatAssistCost(plan.count * plan.cardCredits)}. You have ${formatCredits(plan.remainingCredits)} left.`}</p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="primary" size="sm" className="min-h-11" disabled={shortage !== null}
                aria-describedby={shortage ? shortageId : undefined} onClick={() => void start(plan)}>Read papers</Button>
              <Button type="button" variant="secondary" size="sm" className="min-h-11" onClick={() => setView("collapsed")}>Not now</Button>
            </div>
            {shortage ? <p id={shortageId} className="text-label text-warning">{shortage}</p> : null}
          </>
        ) : (
          <p>{state.message}</p>
        )}
      </div>
    );
  }

  const read = progress?.completed ?? 0;
  let line = `Reading ${Math.min(read + 1, total)} of ${total}…`;
  if (progress?.phase === "waiting") {
    line = `Waiting ${progress.waitSeconds ?? 0}s for the free models' limit to reopen, then continuing. ${read} of ${total} read.`;
  } else if (finished && progress) {
    if (progress.cancelled) line = `Stopped. ${read} of ${total} read.`;
    else if (progress.stoppedKind === "out-of-credits") {
      line = `Stopped: out of credits. ${read} of ${total} read; ${total - read} left.${plan ? ` Credits return ${formatDate(plan.resetsAt)}.` : ""}`;
    } else if (progress.newCardCredits) {
      line = `${progress.stoppedReason} Each paper now uses ${formatAssistCost(progress.newCardCredits)}. ${read} of ${total} read.`;
    } else if (progress.stoppedReason) line = `${progress.stoppedReason} ${read} of ${total} read.`;
    else if (read >= total) line = `All ${total} read. Ask me about them, or add them to a part.`;
    else line = `${read} of ${total} read.`;
  }

  return (
    <div className="flex flex-col gap-1 px-3.5 py-2.5 text-ui text-muted" aria-live="polite">
      <p className="flex flex-wrap items-center gap-2">
        {!finished ? <Spinner className="size-4 animate-spin" /> : null}
        <span className={finished && progress?.stoppedReason ? "text-warning" : undefined}>{line}</span>
        {!finished ? (
          <Button type="button" variant="secondary" size="sm" className="min-h-11" onClick={() => { stopRequested.current = true; }}>Stop</Button>
        ) : progress?.newCardCredits ? (
          <Button type="button" variant="secondary" size="sm" className="min-h-11" onClick={openQuote}>Read the rest</Button>
        ) : null}
      </p>
      {progress?.skipped.map((entry, index) => (
        <p key={`${index}-${entry.title}`} className="text-meta">{`${entry.title}: ${entry.message}`}</p>
      ))}
    </div>
  );
}
