"use client";

import Link from "next/link";
import type { ReactNode, SVGProps } from "react";

function CloseIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" {...props}>
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}

/**
 * Focus mode for a quiz: the whole screen, no sidebar. A close button back to
 * Study, the quiz and where it came from, then whatever the session puts in
 * the middle (progress) and on the right (the layout switch).
 *
 * Laid over the app shell rather than routed outside it, so the session keeps
 * the page's data and the chat helper can still be asked about a question.
 */
export function QuizFocusShell({
  title,
  subtitle,
  progress,
  actions,
  onClose,
  closeLabel = "Leave quiz and go back to Study",
  children,
}: {
  title: string;
  subtitle: string;
  progress?: ReactNode;
  actions?: ReactNode;
  /** Close without leaving the page (a drill going back to its list). */
  onClose?: () => void;
  closeLabel?: string;
  children: ReactNode;
}) {
  const closeClassName =
    "flex size-8 shrink-0 items-center justify-center rounded-control text-muted hover:bg-surface-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

  return (
    <div className="fixed inset-0 z-30 flex flex-col overflow-y-auto bg-background text-foreground">
      <header className="sticky top-0 z-10 flex min-h-14 flex-wrap items-center gap-x-3.5 gap-y-2 border-b border-border bg-background px-4 py-2.5 sm:px-5">
        {onClose ? (
          <button type="button" onClick={onClose} aria-label={closeLabel} className={closeClassName}>
            <CloseIcon className="size-4" />
          </button>
        ) : (
          <Link href="/study" aria-label={closeLabel} className={closeClassName}>
            <CloseIcon className="size-4" />
          </Link>
        )}
        <div className="flex min-w-0 flex-1 flex-col sm:flex-none">
          <span className="truncate font-medium">{title}</span>
          <span className="truncate text-meta text-faint">{subtitle}</span>
        </div>
        {progress ? (
          <div className="order-last flex w-full items-center gap-3 sm:order-none sm:mx-auto sm:w-auto sm:max-w-[360px] sm:flex-1">
            {progress}
          </div>
        ) : (
          <span className="hidden flex-1 sm:block" />
        )}
        {actions}
      </header>
      <div className="flex flex-1 flex-col px-4 py-6 sm:px-6 sm:py-8">{children}</div>
    </div>
  );
}

/**
 * One segment per question. Answered ones are filled (amber for a miss once
 * the answer is known), the current one is gray, the rest are empty.
 */
export function QuizSegments({
  states,
  label,
  valueNow,
  text,
}: {
  states: Array<"right" | "wrong" | "answered" | "current" | "todo">;
  label: string;
  valueNow: number;
  text: string;
}) {
  return (
    <>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={states.length}
        aria-valuenow={valueNow}
        className="grid flex-1 gap-1"
        style={{ gridTemplateColumns: `repeat(${Math.max(1, states.length)}, minmax(0, 1fr))` }}
      >
        {states.map((state, index) => (
          <span
            key={index}
            className={[
              "block h-1 rounded-[2px]",
              state === "right"
                ? "bg-foreground"
                : state === "wrong"
                  ? "bg-warning"
                  : state === "answered"
                    ? "bg-faint"
                    : state === "current"
                      ? "bg-disabled"
                      : "bg-border-strong",
            ].join(" ")}
          />
        ))}
      </div>
      <span className="font-mono text-meta whitespace-nowrap text-muted">{text}</span>
    </>
  );
}
