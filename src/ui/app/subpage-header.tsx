import Link from "next/link";
import type { ReactNode } from "react";

// The top of a page you went *into* from a section: a quiet way back, then
// the same plain title row every section page opens with ("Study", "Library").
// Graphite has no eyebrow over the title and no bar around it.

type SubpageHeaderProps = {
  backLabel: string;
  /** A link for a real route; use `onBack` for a same-page view change. */
  backHref?: string;
  onBack?: () => void;
  title: ReactNode;
  /** One line under the title: counts, where it came from. */
  description?: ReactNode;
  /** Buttons opposite the title. At most one of them is primary. */
  actions?: ReactNode;
};

const backClassName =
  "inline-flex w-fit items-center gap-1.5 rounded-row text-meta text-faint transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function BackArrow() {
  return (
    <svg viewBox="0 0 24 24" fill="none" width="14" height="14" aria-hidden="true">
      <path d="M14 6l-6 6 6 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function SubpageHeader({ backLabel, backHref, onBack, title, description, actions }: SubpageHeaderProps) {
  return (
    <header className="flex flex-col gap-2">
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
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h1 className="text-wrap-balance text-title font-semibold tracking-[-0.01em] text-foreground">{title}</h1>
          {description ? <p className="text-faint">{description}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
    </header>
  );
}
