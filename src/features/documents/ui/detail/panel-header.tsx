import type { ReactNode } from "react";

// The top of every workspace panel: a title, one line of provenance, and the
// actions for that artifact. Written once because six panels used it and the
// old page had six slightly different versions of the same three elements.

export function PanelHeader({
  title,
  meta,
  actions,
}: {
  title: string;
  meta?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-6">
      <div className="min-w-0">
        <h2 className="text-[22px] text-foreground">{title}</h2>
        {meta ? (
          <p className="mt-2 text-[13px] leading-[22px] text-muted">{meta}</p>
        ) : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

/** The rule every panel body sits under. */
export function PanelBody({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={["border-t border-border pt-6", className]
        .filter(Boolean)
        .join(" ")}
    >
      {children}
    </div>
  );
}

/** What a panel says when its artifact does not exist yet. */
export function PanelEmptyState({
  description,
  children,
}: {
  description: string;
  children: ReactNode;
}) {
  return (
    <PanelBody className="max-w-[640px] pt-10">
      <p className="text-base leading-[30px] text-muted">{description}</p>
      <div className="mt-6 flex flex-wrap gap-2.5">{children}</div>
    </PanelBody>
  );
}
