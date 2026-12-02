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

function NoteIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M6 3.5h8.5L19 8v12.5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-16a1 1 0 0 1 1-1Z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path d="M14 3.5V8h4.5" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M8.5 12.5h7M8.5 16h4.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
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
   * A second thing to do with the quote, shown beside "Ask about this".
   *
   * Research passes "Save as note" here rather than mounting a selection
   * widget of its own: PRODUCT.md principle 5, and more to the point it is the
   * gesture students have already learned on documents and chat replies. A
   * parallel widget would be a second listener fighting the same
   * `selectionchange` event over the same text layer.
   *
   * Left generic — a label and a handler — so the next surface with something
   * to do with a quotation does not have to edit this component either.
   */
  secondaryAction?: {
    label: string;
    onSelect: (selectedText: string) => void;
  };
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
  secondaryAction,
  enabled = true,
}: AskAboutSelectionProps) {
  if (!enabled) {
    return <>{children}</>;
  }

  return (
    <SelectionListener onAsk={onAsk} secondaryAction={secondaryAction}>
      {children}
    </SelectionListener>
  );
}

function SelectionListener({
  children,
  onAsk,
  secondaryAction,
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

  // One dismissal for both pills, so a second action cannot forget to clear
  // the selection and leave the bar floating over nothing.
  const runAndDismiss = useCallback(
    (run: (text: string) => void) => {
      if (!button) {
        return;
      }

      run(button.text);
      window.getSelection()?.removeAllRanges();
      setButton(null);
    },
    [button],
  );

  return (
    <div ref={containerRef} className="relative">
      {children}
      {button
        ? createPortal(
            <div
              // A mousedown anywhere on the bar would otherwise collapse the
              // text selection before any click handler reads it.
              onMouseDown={(event) => event.preventDefault()}
              style={{
                position: "fixed",
                left: button.x,
                top: button.y,
                transform: "translate(-50%, -130%)",
              }}
              // Portalled to <body> on purpose: `.surface-card` once carried
              // a backdrop-filter blur, and any card or panel may again carry
              // a transform. Per the CSS spec a `backdrop-filter`/`filter`/`transform` ancestor
              // creates a new containing block for `position: fixed`
              // descendants — the button would render pinned to the card's
              // box instead of the viewport, nowhere near the selection.
              role="toolbar"
              aria-label="Selected text"
              className="z-50 flex items-center gap-0.5 rounded-control border border-border-stronger bg-surface-2 p-1 shadow-[var(--shadow)]"
            >
              <button
                type="button"
                onClick={() => runAndDismiss(handleAsk)}
                className="inline-flex h-7 items-center gap-1.5 rounded-row bg-primary px-2.5 text-meta font-medium text-on-primary hover:bg-primary-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <AskIcon className="size-3.5" />
                Ask about this
              </button>
              {secondaryAction ? (
                <button
                  type="button"
                  onClick={() => runAndDismiss(secondaryAction.onSelect)}
                  className="inline-flex h-7 items-center gap-1.5 rounded-row px-2.5 text-meta text-body hover:bg-active hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <NoteIcon className="size-3.5" />
                  {secondaryAction.label}
                </button>
              ) : null}
              <button
                type="button"
                onClick={() =>
                  runAndDismiss((text) => {
                    // Clipboard access can be refused (permissions, an
                    // insecure context); the selection is cleared either way.
                    void navigator.clipboard?.writeText(text).catch(() => {});
                  })
                }
                className="inline-flex h-7 items-center rounded-row px-2.5 text-meta text-body hover:bg-active hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Copy
              </button>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
