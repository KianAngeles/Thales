"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Button } from "@/src/ui/button";

// Ask a question again for credits. The price is only fetched on a click and
// the student confirms the number they saw: the first click sends nothing but
// the quote request. Used after a flag and under a reply answered from some
// of the papers.

export type AskAgainRequest = { messageId: string; quotedCredits: number; question: string; mode?: "all" };

type AskQuoteProps = {
  projectId: string;
  sessionId: string;
  messageId: string;
  /** Re-ask with every readable paper. Omitted: re-ask a flagged reply. */
  mode?: "all";
  /** The button that fetches the price. */
  triggerLabel: string;
  /** Names the action in the price line: "<priceLabel> · up to N credits". */
  priceLabel: string;
  busy: boolean;
  /** Resolves with a higher price when the server refused to run at the quoted one. */
  onAskAgain: (request: AskAgainRequest) => Promise<{ quote?: number } | undefined>;
  /** Wraps the trigger while no price is showing, so a caller can put text beside it. */
  renderTrigger?: (button: ReactNode) => ReactNode;
  /** A quiet underlined link-style trigger, for a line of muted text, in place of the secondary button. */
  quietTrigger?: boolean;
};

const numberFormat = new Intl.NumberFormat("en-US");
const quoteFailed = "The price could not be checked. Try again in a moment.";

export function AskQuote({
  projectId, sessionId, messageId, mode, triggerLabel, priceLabel, busy, onAskAgain, renderTrigger, quietTrigger,
}: AskQuoteProps) {
  const priceId = useId();
  const confirmButton = useRef<HTMLButtonElement>(null);
  const askButton = useRef<HTMLButtonElement>(null);
  const pendingFocus = useRef<"confirm" | "ask" | null>(null);
  const mounted = useRef(true);
  const [quote, setQuote] = useState<{ credits: number; question: string; papers?: string } | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    const element = target === "confirm" ? confirmButton.current : askButton.current;
    if (element) {
      pendingFocus.current = null;
      element.focus();
    }
  }, [quote, quoting]);

  async function fetchQuote() {
    // aria-disabled keeps the trigger focusable while a reply streams, so a click must be ignored here.
    if (busy || quoting) return;
    setQuoting(true);
    setAskError(null);
    try {
      const response = await fetch("/api/research/messages/quote", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ projectId, sessionId, messageId, ...(mode ? { mode } : {}) }),
      });
      const payload = await response.json().catch(() => null);
      if (!mounted.current) return;
      if (response.ok && typeof payload?.credits === "number" && typeof payload?.question === "string") {
        pendingFocus.current = "confirm";
        // "All" is not offered when only some of the papers fit one request.
        const some = mode === "all" && typeof payload.givenCount === "number" && payload.givenCount < payload.availableCount;
        setQuote({
          credits: payload.credits, question: payload.question,
          ...(some ? { papers: `Ask again using ${payload.givenCount} of ${payload.availableCount} papers` } : {}),
        });
      } else {
        pendingFocus.current = "ask";
        setAskError(typeof payload?.message === "string" ? payload.message : quoteFailed);
      }
    } catch {
      if (mounted.current) {
        pendingFocus.current = "ask";
        setAskError(quoteFailed);
      }
    } finally {
      if (mounted.current) setQuoting(false);
    }
  }

  async function confirm() {
    if (!quote || busy) return;
    setAskError(null);
    const current = quote;
    setQuote(null);
    const result = await onAskAgain({
      messageId, quotedCredits: current.credits, question: current.question, ...(mode ? { mode } : {}),
    });
    if (result?.quote !== undefined && mounted.current) {
      pendingFocus.current = "confirm";
      setQuote({ credits: result.quote, question: current.question });
    }
  }

  function cancelQuote() {
    pendingFocus.current = "ask";
    setQuote(null);
  }

  const trigger = quietTrigger ? (
    <button ref={askButton} type="button" aria-disabled={busy || undefined} disabled={quoting} onClick={() => { void fetchQuote(); }}
      className="min-h-11 min-w-0 rounded-control px-1 py-1.5 text-left text-foreground underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50">
      {triggerLabel}
    </button>
  ) : (
    <Button ref={askButton} type="button" variant="secondary" size="sm"
      className="min-h-11 h-auto min-w-0 whitespace-normal py-1.5 text-left aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
      aria-disabled={busy || undefined} disabled={quoting} onClick={() => { void fetchQuote(); }}>
      {triggerLabel}
    </Button>
  );

  return (
    <>
      {/* The status region is rendered empty first and filled when the price arrives, so a screen reader announces it. */}
      <div className={quote ? "flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1" : "contents"}>
        <p id={priceId} role="status" aria-live="polite" className="text-ui text-body">
          {quote ? `${quote.papers ?? priceLabel} · up to ${numberFormat.format(quote.credits)} ${quote.credits === 1 ? "credit" : "credits"}` : null}
        </p>
        {quote ? (
          <>
            <Button ref={confirmButton} type="button" size="sm" className="min-h-11 aria-disabled:cursor-not-allowed aria-disabled:opacity-50" aria-describedby={priceId} aria-disabled={busy || undefined} onClick={() => { void confirm(); }}>Confirm</Button>
            <Button type="button" variant="ghost" size="sm" className="min-h-11" onClick={cancelQuote}>Cancel</Button>
          </>
        ) : renderTrigger ? renderTrigger(trigger) : <div className="flex">{trigger}</div>}
      </div>
      {askError ? <p role="alert" className="text-meta text-warning">{askError}</p> : null}
    </>
  );
}
