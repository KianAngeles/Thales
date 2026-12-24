"use client";

import { useActionState, useEffect, useId, useRef, useState } from "react";
import {
  fillAiDetailsAction,
  quoteAiDetailsAction,
  type AiDetailsState,
} from "@/src/features/research/actions/ai-source-details";
import { Button } from "@/src/ui/button";

// "Fill in details with AI", behind a shown price. The first click only asks
// what it would cost; nothing runs until the student presses Confirm on the
// number they saw. Follows the chat's quote pattern (ask-quote.tsx): the price
// sits in a live region, focus lands on Confirm, and Cancel restores the
// trigger. Used for one source on its page and for a batch after an upload.

const numberFormat = new Intl.NumberFormat("en-US");
const quoteFailed = "The price could not be checked. Try again in a moment.";

function papers(count: number) {
  return count === 1 ? "1 paper" : `${count} papers`;
}

/** Papers another tab was filling in: this fill left them alone and did not charge. */
function skippedLine(count: number) {
  return count === 1
    ? "1 paper was skipped because another tab is filling it in. You weren't charged for it."
    : `${count} papers were skipped because another tab is filling them in. You weren't charged for them.`;
}

export function FillDetailsWithAi({
  projectId,
  sourceIds,
  onFilled,
}: {
  projectId: string;
  /** The sources that could use it. One id reads as the single button. */
  sourceIds: string[];
  /** Called once a fill has filled at least one source. */
  onFilled?: () => void;
}) {
  const priceId = useId();
  const confirmButton = useRef<HTMLButtonElement>(null);
  const askButton = useRef<HTMLButtonElement>(null);
  const statusLine = useRef<HTMLParagraphElement>(null);
  const pendingFocus = useRef<"confirm" | "ask" | null>(null);
  const [state, formAction, pending] = useActionState<AiDetailsState, FormData>(fillAiDetailsAction, {});
  const [seenState, setSeenState] = useState(state);
  const [quote, setQuote] = useState<{ credits: number; sourceIds: string[] } | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A completed fill hands back a new state object. A higher price replaces
  // the one on screen (nothing ran); a fill ends the quote either way.
  if (state !== seenState) {
    setSeenState(state);
    if (state.quote !== undefined) {
      pendingFocus.current = "confirm";
      setQuote((current) => (current ? { ...current, credits: state.quote as number } : current));
    } else {
      setQuote(null);
    }
  }

  useEffect(() => {
    if (state.filled && state.filled > 0) onFilled?.();
  }, [state, onFilled]);

  // Confirm unmounts when the fill ends, which would drop focus to the page.
  useEffect(() => {
    if ((state.filled ?? 0) > 0 || (state.skipped ?? 0) > 0) statusLine.current?.focus();
  }, [state]);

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
    setQuoting(true);
    setError(null);
    try {
      const result = await quoteAiDetailsAction({ projectId, sourceIds });
      if ("message" in result) {
        pendingFocus.current = "ask";
        setError(result.message);
      } else {
        pendingFocus.current = "confirm";
        setQuote(result);
      }
    } catch {
      pendingFocus.current = "ask";
      setError(quoteFailed);
    } finally {
      setQuoting(false);
    }
  }

  function cancel() {
    pendingFocus.current = "ask";
    setQuote(null);
  }

  const filled = (state.filled ?? 0) > 0 && !quote;
  const result = quote ? null : [
    filled ? `Filled in details for ${papers(state.filled ?? 0)}.` : null,
    (state.skipped ?? 0) > 0 ? skippedLine(state.skipped ?? 0) : null,
  ].filter(Boolean).join(" ") || null;
  const count = quote ? quote.sourceIds.length : sourceIds.length;
  const label = count === 1 ? "Fill in details with AI" : `Fill in details with AI for ${count} papers`;
  const price = quote
    ? `${label} · up to ${numberFormat.format(quote.credits)} ${quote.credits === 1 ? "credit" : "credits"}`
    : null;

  return (
    <div className="space-y-2">
      <div className={quote ? "flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2" : undefined}>
        {/* Rendered empty and filled when the price arrives, so a screen reader announces it. */}
        <p
          ref={statusLine}
          id={priceId}
          tabIndex={-1}
          role="status"
          aria-live="polite"
          className={quote ? "text-ui text-body outline-none" : "text-ui text-muted outline-none"}
        >
          {price ?? result}
        </p>

        {quote ? (
          <form action={formAction} className="flex flex-wrap items-center gap-3">
            <input type="hidden" name="projectId" value={projectId} />
            {quote.sourceIds.map((id) => (
              <input key={id} type="hidden" name="sourceId" value={id} />
            ))}
            <input type="hidden" name="quotedCredits" value={quote.credits} />
            <Button ref={confirmButton} type="submit" size="sm" className="min-h-11" aria-describedby={priceId} disabled={pending}>
              Confirm
            </Button>
            <Button type="button" variant="ghost" size="sm" className="min-h-11" onClick={cancel} disabled={pending}>
              Cancel
            </Button>
          </form>
        ) : !filled ? (
          <Button
            ref={askButton}
            type="button"
            variant="secondary"
            size="sm"
            className="min-h-11 h-auto min-w-0 whitespace-normal py-1.5 text-left"
            disabled={quoting}
            onClick={() => { void fetchQuote(); }}
          >
            {label}
          </Button>
        ) : null}
      </div>

      {/* A price change is only worth saying beside the new price. */}
      {state.message && (quote || state.quote === undefined) ? <p role="alert" className="text-meta text-warning">{state.message}</p> : null}
      {error ? <p role="alert" className="text-meta text-warning">{error}</p> : null}
    </div>
  );
}
