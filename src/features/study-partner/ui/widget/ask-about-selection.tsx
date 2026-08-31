"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ReactNode, SVGProps } from "react";
import { useAskWidget } from "@/src/features/study-partner/ui/widget/ask-widget-context";

function AskIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M9.5 9a2.5 2.5 0 1 1 3.5 2.29c-.7.32-1 .86-1 1.46v.25M12 16.5h.01M4 12a8 8 0 1 1 3.6 6.68L4 20l1.32-3.6A7.96 7.96 0 0 1 4 12Z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

type SelectionButtonState = { x: number; y: number; text: string };

type AskAboutSelectionProps = {
  children: ReactNode;
  /**
   * What happens with the quoted text when the button is clicked. Defaults
   * to opening the floating chat widget (the document-summary use case);
   * pass an override to hand the quote somewhere else instead — e.g. the
   * study-partner page prefilling its own, already-open composer rather
   * than a widget that isn't even mounted there.
   */
  onAsk?: (selectedText: string) => void;
  /**
   * The student's "Ask about a selection" setting. Off, the children render
   * bare — no wrapper, no listener, no pill — rather than being wrapped in
   * something that has been told to keep quiet.
   */
  enabled?: boolean;
};

/**
 * Wraps read-only text (a saved summary, a chat reply, the rendered pages of
 * a PDF) so selecting a phrase surfaces a floating "Ask about this" button.
 * Scoped to plain DOM text, which react-pdf's text layer also counts as.
 *
 * The `enabled` gate lives out here rather than inside the listener because
 * hooks cannot be skipped conditionally: off, nothing below is mounted at all.
 */
export function AskAboutSelection({
  children,
  onAsk,
  enabled = true,
}: AskAboutSelectionProps) {
  if (!enabled) {
    return <>{children}</>;
  }

  return <SelectionListener onAsk={onAsk}>{children}</SelectionListener>;
}

function SelectionListener({
  children,
  onAsk,
}: Omit<AskAboutSelectionProps, "enabled">) {
  const containerRef = useRef<HTMLDivElement>(null);
  const askWidget = useAskWidget();
  const handleAsk = onAsk ?? askWidget;
  const [button, setButton] = useState<SelectionButtonState | null>(null);

  useEffect(() => {
    function handleSelectionChange() {
      const container = containerRef.current;
      const selection = window.getSelection();

      if (!container || !selection || selection.isCollapsed || selection.rangeCount === 0) {
        setButton(null);
        return;
      }

      const anchorNode = selection.anchorNode;
      const focusNode = selection.focusNode;

      if (!anchorNode || !focusNode || !container.contains(anchorNode) || !container.contains(focusNode)) {
        setButton(null);
        return;
      }

      const text = selection.toString().trim();

      if (!text) {
        setButton(null);
        return;
      }

      const rect = selection.getRangeAt(0).getBoundingClientRect();

      setButton({ x: rect.left + rect.width / 2, y: rect.top, text });
    }

    document.addEventListener("selectionchange", handleSelectionChange);

    return () => document.removeEventListener("selectionchange", handleSelectionChange);
  }, []);

  const handleClick = useCallback(() => {
    if (!button) {
      return;
    }

    handleAsk(button.text);
    window.getSelection()?.removeAllRanges();
    setButton(null);
  }, [button, handleAsk]);

  return (
    <div ref={containerRef} className="relative">
      {children}
      {button
        ? createPortal(
            <button
              type="button"
              // A mousedown on the button would otherwise collapse the text
              // selection before the click handler ever reads it.
              onMouseDown={(event) => event.preventDefault()}
              onClick={handleClick}
              style={{
                position: "fixed",
                left: button.x,
                top: button.y,
                transform: "translate(-50%, -130%)",
              }}
              // Portalled to <body> on purpose: cards on this page use
              // `.surface-card` (backdrop-filter: blur), and per the CSS
              // spec a `backdrop-filter`/`filter`/`transform` ancestor
              // creates a new containing block for `position: fixed`
              // descendants — the button would render pinned to the card's
              // box instead of the viewport, nowhere near the selection.
              className="z-50 inline-flex items-center gap-1.5 rounded-full border border-primary bg-primary px-3.5 py-2 text-xs font-semibold text-white shadow-[var(--shadow)] hover:bg-primary-strong"
            >
              <AskIcon className="size-3.5" />
              Ask about this
            </button>,
            document.body,
          )
        : null}
    </div>
  );
}
