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
    <div className="rounded-card border border-dashed border-border-strong px-6 py-10 text-center">
      {icon ? (
        <span
          aria-hidden
          className="mx-auto mb-4 flex size-10 items-center justify-center rounded-panel border border-border-strong bg-surface text-muted"
        >
          {icon}
        </span>
      ) : null}
      <p className="text-reading font-medium text-foreground">{title}</p>
      <p className="mx-auto mt-1.5 max-w-xl text-ui leading-6 text-muted">
        {description}
      </p>
      {action ? <div className="mt-5 flex justify-center">{action}</div> : null}
    </div>
  );
}
