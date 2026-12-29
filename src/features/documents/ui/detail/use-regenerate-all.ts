"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  checkRegenerateAction,
  regeneratePartAction,
} from "@/src/features/documents/actions/regenerate";
import {
  NOTHING_TO_REGENERATE,
  REGENERATE_PARTS,
  REGENERATE_UNREACHABLE,
  regenerateReport,
  regenerateStep,
  type RegenerateOutcome,
  type RegeneratePrices,
} from "@/src/features/documents/domain/regenerate";
import { PRICE_CHANGED_MESSAGE } from "@/src/features/documents/domain/study-set-size";
import { useSetRegenerating } from "@/src/features/documents/ui/detail/regenerating-context";

const partsOf = (prices: RegeneratePrices) => REGENERATE_PARTS.filter((part) => prices[part] !== undefined);

/**
 * Runs "Regenerate everything" from the open page, one part after another, and
 * keeps where it is. Used by the header, which stays when the dialog closes.
 *
 * It lives only in this page: leaving stops it before the next part, and a
 * reload starts with nothing running.
 */
export function useRegenerateAll(documentId: string, pagePrices: RegeneratePrices) {
  const router = useRouter();
  const setRegenerating = useSetRegenerating();
  const [open, setOpen] = useState(false);
  /** Running: the check first, as an empty text, then "2 of 3: flashcards". */
  const [progress, setProgress] = useState<string | null>(null);
  /** Why nothing was started. */
  const [refusal, setRefusal] = useState<string | null>(null);
  const [report, setReport] = useState<ReturnType<typeof regenerateReport> | null>(null);
  // Said by the live region of wherever the student was when it changed, so that
  // opening or closing the dialog doesn't say it again.
  const [announcement, setAnnouncement] = useState<{ text: string; inDialog: boolean } | null>(null);
  const [quotes, setQuotes] = useState<RegeneratePrices | null>(null);
  const isOpen = useRef(false);
  const current = useRef<{ left: boolean } | null>(null);
  // By value: the page sends the same prices again whenever it is drawn, and
  // that must not undo a newer quote.
  const pagePriceKey = JSON.stringify(pagePrices);
  const [seenPriceKey, setSeenPriceKey] = useState(pagePriceKey);

  if (pagePriceKey !== seenPriceKey) {
    setSeenPriceKey(pagePriceKey);
    setQuotes(null);
  }

  useEffect(() => {
    const leave = () => {
      if (current.current) current.current.left = true;
    };

    // The browser can keep a page it left and show it again as it was.
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, []);

  const prices = quotes ?? pagePrices;

  function show(next: boolean) {
    isOpen.current = next;
    setOpen(next);

    // What was on screen has been read. A run goes on, and one that ends later
    // shows its result on the page.
    if (!current.current) {
      setRefusal(null);
      setReport(null);
    }
  }

  function announce(text: string) {
    setAnnouncement({ text, inDialog: isOpen.current });
  }

  /** Refreshes once the server answers: a refresh that fails makes Next load the whole page again, and typed text with it. */
  async function refreshWhenReachable(run: { left: boolean }) {
    const reachable = await fetch("/api/usage", { cache: "no-store" }).then((response) => response.ok, () => false);

    if (run.left) {
      return;
    }

    if (reachable) {
      router.refresh();
    } else {
      window.addEventListener("online", () => void refreshWhenReachable(run), { once: true });
    }
  }

  /** Asks the server about every part before the first. True when they can run. */
  async function check() {
    const answer = await checkRegenerateAction({ documentId, prices }).catch(() => null);

    if (answer?.status === "ready") {
      return true;
    }

    if (answer?.status === "price") {
      setQuotes(answer.prices);
    }

    setRefusal(
      answer === null ? REGENERATE_UNREACHABLE
        : answer.status === "price" ? PRICE_CHANGED_MESSAGE
          : answer.status === "gone" ? NOTHING_TO_REGENERATE
            : answer.message,
    );
    return false;
  }

  async function runParts(run: { left: boolean }) {
    const parts = partsOf(prices);
    const outcomes: RegenerateOutcome[] = [];
    let stopped = false;

    for (const [index, part] of parts.entries()) {
      if (stopped || run.left) {
        outcomes.push({ part, result: { status: "skipped" } });
        continue;
      }

      const step = regenerateStep(index, parts.length, part);
      setProgress(step);
      announce(step);

      const result = await regeneratePartAction({ documentId, part, quotedCredits: prices[part]! })
        .catch(() => ({ status: "lost" as const }));

      outcomes.push({ part, result });
      stopped = result.status === "limit" || result.status === "lost";

      if (result.status === "lost") {
        void refreshWhenReachable(run);
      } else if (!run.left) {
        // The answer brings the new page with it, but Next drops that when a tab
        // was opened meanwhile. Asked for before the next part, or it would wait
        // behind it.
        router.refresh();
      }
    }

    const ended = regenerateReport(outcomes);
    setReport(ended);
    announce(ended.text);
  }

  async function start() {
    // Read at once: two presses can come before the button is drawn as off.
    if (current.current) {
      return;
    }

    const run = { left: false };
    current.current = run;
    setRefusal(null);
    setReport(null);
    setAnnouncement(null);
    setProgress("");
    setRegenerating(true);

    try {
      // Nothing is charged by the check, and it waits behind anything else the
      // page is doing, so a page drawn again by that never gets to the parts.
      if ((await check()) && !run.left) {
        await runParts(run);
      }
    } finally {
      current.current = null;
      setProgress(null);
      setRegenerating(false);
    }
  }

  return {
    open,
    show: () => show(true),
    close: () => show(false),
    start,
    running: progress !== null,
    progress,
    refusal,
    report,
    dismiss: () => { setRefusal(null); setReport(null); },
    announcement,
    price: partsOf(prices).reduce((total, part) => total + prices[part]!, 0),
  };
}

export type RegenerateAll = ReturnType<typeof useRegenerateAll>;
