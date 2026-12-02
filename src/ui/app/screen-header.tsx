import Link from "next/link";
import type { ReactNode } from "react";

// The bar that opens a screen you navigated *into* — quiz setup, results,
// attempt history, the deck editor. A way back on the left, the facts about
// what you are looking at on the right.
//
// Deliberately a rounded bar inside the content column rather than the
// full-bleed rule the mockup draws: the app shell owns the padding on <main>,
// and going edge to edge would mean unpicking that for every page in the app.

type ScreenHeaderProps = {
  backLabel: string;
  /** A link for a real route; use `onBack` for a same-page view change. */
  backHref?: string;
  onBack?: () => void;
  /** Small facts in mono, e.g. "12 questions", "Model gemini-2.5-flash". */
  meta?: string[];
  /** Anything richer than meta — a button, a badge. */
  children?: ReactNode;
};

const backClassName =
  "inline-flex items-center gap-2 rounded-row text-ui font-medium text-muted transition hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function BackArrow() {
  return (
    <svg viewBox="0 0 24 24" fill="none" width="16" height="16" aria-hidden>
      <path
        d="M14 6l-6 6 6 6"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function ScreenHeader({
  backLabel,
  backHref,
  onBack,
  meta,
  children,
}: ScreenHeaderProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 rounded-panel border border-border bg-surface px-[18px] py-3">
      {backHref ? (
        <Link href={backHref} className={backClassName}>
          <BackArrow />
          {backLabel}
        </Link>
      ) : (
        <button type="button" onClick={onBack} className={backClassName}>
          <BackArrow />
          {backLabel}
        </button>
      )}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {meta && meta.length > 0 ? (
          <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-meta text-faint">
            {meta.map((item) => (
              <span key={item}>{item}</span>
            ))}
          </div>
        ) : null}
        {children}
      </div>
    </div>
  );
}
