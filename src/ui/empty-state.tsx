import type { ReactNode } from "react";

type EmptyStateProps = {
  title: string;
  description: string;
  action?: ReactNode;
  /** A glyph above the heading, so an empty shelf still looks composed. */
  icon?: ReactNode;
};

export function EmptyState({
  title,
  description,
  action,
  icon,
}: EmptyStateProps) {
  return (
    <div className="rounded-[24px] border border-dashed border-border bg-background/70 px-6 py-10 text-center">
      {icon ? (
        <span
          aria-hidden
          className="mx-auto mb-5 flex size-12 items-center justify-center rounded-[16px] border border-border bg-surface text-muted"
        >
          {icon}
        </span>
      ) : null}
      <p className="text-lg font-semibold text-foreground">{title}</p>
      <p className="mx-auto mt-3 max-w-xl text-sm leading-7 text-muted">
        {description}
      </p>
      {action ? <div className="mt-5 flex justify-center">{action}</div> : null}
    </div>
  );
}
