import type { ReactNode } from "react";

// The top of every document tab: one mono line saying what this is and where
// it came from, and the actions for it. Written once so the four tabs cannot
// drift into four versions of the same two elements.

export function PanelHeader({ meta, actions }: { meta?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      {meta ? <p className="min-w-0 font-mono text-label text-faint">{meta}</p> : <span />}
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

/** What a tab says when its output does not exist yet. */
export function PanelEmptyState({ description, children }: { description: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-4 rounded-panel border border-border px-5 py-6">
      <p className="text-reading text-muted">{description}</p>
      <div className="flex flex-wrap items-start gap-2.5">{children}</div>
    </div>
  );
}
