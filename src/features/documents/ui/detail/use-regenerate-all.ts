"use client";

import { useRouter } from "next/navigation";
import { startTransition, useEffect, useRef, useState } from "react";
import {
  checkRegenerateAction,
  regeneratePartAction,
} from "@/src/features/documents/actions/regenerate";
import {
  NOTHING_TO_REGENERATE,
  PAGE_IS_BUSY,
  REGENERATE_CHECKING,
  REGENERATE_PARTS,
  REGENERATE_UNREACHABLE,
  regenerateReport,
  regenerateStep,
  type RegenerateOutcome,
  type RegeneratePrices,
} from "@/src/features/documents/domain/regenerate";
import { PRICE_CHANGED_MESSAGE } from "@/src/features/documents/domain/study-set-size";
import { useSetRegenerating } from "@/src/features/documents/ui/detail/regenerating-context";
import { isActionPending, tellRouter, trackAction } from "@/src/ui/app/pending-actions";

/** The longest a new page is waited for before the next part, in milliseconds. */
const NEW_PAGE_LIMIT = 10_000;

const partsOf = (prices: RegeneratePrices) => REGENERATE_PARTS.filter((part) => prices[part] !== undefined);

/** Whether this click opens another page in this tab. */
function leavesPage(event: MouseEvent) {
  const link = event.target instanceof Element ? event.target.closest("a") : null;

  if (
    !link?.href ||
    event.defaultPrevented ||
    event.button !== 0 ||
    event.ctrlKey || event.metaKey || event.shiftKey || event.altKey ||
    link.hasAttribute("download") ||
    (link.target && link.target !== "_self")
  ) {
    return false;
  }

  const { protocol, origin, pathname } = new URL(link.href);

  return (
    /^https?:$/.test(protocol) &&
    // A route that answers with a file leaves this page open.
    !pathname.startsWith("/api/") &&
    (origin !== window.location.origin || pathname !== window.location.pathname)
  );
}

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
  /** Running: the price check first, then "2 of 3: flashcards". */
  const [progress, setProgress] = useState<string | null>(null);
  /** Why nothing was started. */
  const [refusal, setRefusal] = useState<string | null>(null);
  const [report, setReport] = useState<ReturnType<typeof regenerateReport> | null>(null);
  // Said by the live region of wherever the student was when it changed, so that
  // opening or closing the dialog doesn't say it again.
  const [announcement, setAnnouncement] = useState<{ text: string; inDialog: boolean } | null>(null);
  const [quotes, setQuotes] = useState<RegeneratePrices | null>(null);
  const isOpen = useRef(false);
  const current = useRef<{ left: boolean; pathname: string } | null>(null);
  /** Ended with the page, and what waits for the connection with it. */
  const mounted = useRef(new AbortController());
  /** Changes together with the page that a refresh brings. */
  const [pagesDrawn, setPagesDrawn] = useState(0);
  const pageDrawn = useRef<(() => void) | null>(null);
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

    // A new page takes a moment to come, and a part that ends meanwhile must not
    // start the next. In the capture phase: Next's own links cancel the click
    // once they have taken it.
    const click = (event: MouseEvent) => {
      if (leavesPage(event)) leave();
    };
    const back = () => {
      if (current.current?.pathname !== window.location.pathname) leave();
    };
    const page = new AbortController();
    const { signal } = page;

    mounted.current = page;
    // The browser can keep a page it left and show it again as it was.
    window.addEventListener("pagehide", leave, { signal });
    window.addEventListener("popstate", back, { signal });
    document.addEventListener("click", click, { capture: true, signal });
    return () => {
      page.abort();
      leave();
    };
  }, []);

  useEffect(() => pageDrawn.current?.(), [pagesDrawn]);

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
  async function refreshWhenReachable({ signal } = mounted.current) {
    const reachable = await fetch("/api/usage", { cache: "no-store" }).then((response) => response.ok, () => false);

    if (signal.aborted) {
      return;
    }

    if (reachable) {
      router.refresh();
    } else {
      window.addEventListener("online", () => void refreshWhenReachable(), { once: true, signal });
    }
  }

  /**
   * Refreshes the page, and ends once the new one is on screen.
   *
   * Next puts a server action that is running in the same state as the page, so
   * a page that isn't drawn yet stays away until that action ends. Sending the
   * next part too early would hide this one's result for all that time.
   */
  function drawNewPage({ signal } = mounted.current) {
    return new Promise<void>((resolve) => {
      const end = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", end);
        if (pageDrawn.current === end) pageDrawn.current = null;
        resolve();
      };
      // A page that is slow or never comes doesn't stop the run.
      const timer = setTimeout(end, NEW_PAGE_LIMIT);

      signal.addEventListener("abort", end);
      pageDrawn.current = end;
      // One transition: React shows the count only together with the page.
      startTransition(() => {
        router.refresh();
        setPagesDrawn((count) => count + 1);
      });
    });
  }

  /** Asks the server about every part before the first. True when they can run. */
  async function check() {
    const answer = await trackAction(checkRegenerateAction({ documentId, prices })).catch(() => null);

    if (answer?.status === "ready") {
      return true;
    }

    if (answer?.status === "price") {
      setQuotes(answer.prices);
    }

    // The refusal is an alert of its own, and the next check is said again.
    setAnnouncement(null);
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

      const result = await trackAction(regeneratePartAction({ documentId, part, quotedCredits: prices[part]! }))
        .catch(() => ({ status: "lost" as const }));

      outcomes.push({ part, result });
      stopped = result.status === "limit" || result.status === "lost";

      if (result.status === "lost") {
        void refreshWhenReachable();
      } else if (!run.left) {
        // The tab the student opened meanwhile, or the refresh puts the old
        // address back. This can drop the new page that came with the answer, so
        // that is asked for again.
        tellRouter();
        const drawn = drawNewPage();

        if (!stopped && index < parts.length - 1) {
          await drawn;
        }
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

    // Its answer may draw the page again from scratch, which would end the run
    // without a word, or change what would be regenerated.
    if (isActionPending()) {
      setRefusal(PAGE_IS_BUSY);
      return;
    }

    const run = { left: false, pathname: window.location.pathname };
    current.current = run;
    setRefusal(null);
    setReport(null);
    announce(REGENERATE_CHECKING);
    setProgress(REGENERATE_CHECKING);
    setRegenerating(true);

    try {
      // Nothing is charged by the check, and it waits behind anything else the
      // page is doing, so a page drawn again by that never gets to the parts.
      if (await check()) {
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
