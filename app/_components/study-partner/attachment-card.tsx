import type { SVGProps } from "react";

function DocumentIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M7 3.5h6.5L18 8v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4.5A1 1 0 0 1 7 3.5Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path d="M13.5 3.5V8H18" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}

function SpinnerIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2" strokeOpacity="0.25" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function XIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

type AttachmentCardProps = {
  title: string;
  subtitle?: string;
  loading?: boolean;
  onRemove?: () => void;
};

export function AttachmentCard({
  title,
  subtitle = "PDF",
  loading = false,
  onRemove,
}: AttachmentCardProps) {
  return (
    <div className="flex max-w-60 items-center gap-3 rounded-2xl border border-border/60 bg-surface px-3 py-2.5 shadow-[0_4px_16px_rgba(0,0,0,0.06)]">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
        {loading ? (
          <SpinnerIcon className="size-5 animate-spin" />
        ) : (
          <DocumentIcon className="size-5" />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-foreground">{title}</p>
        <p className="text-xs font-medium uppercase tracking-[0.08em] text-muted">
          {loading ? "Uploading..." : subtitle}
        </p>
      </div>
      {onRemove ? (
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${title} attachment`}
          className="flex size-6 shrink-0 items-center justify-center rounded-full text-muted hover:bg-surface-strong hover:text-foreground"
        >
          <XIcon className="size-3.5" />
        </button>
      ) : null}
    </div>
  );
}
