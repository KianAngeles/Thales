import {
  DocumentIcon,
  SpinnerIcon,
  XIcon,
} from "@/app/_components/study-partner/icons";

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
          className="flex size-6 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-surface-strong hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <XIcon className="size-3.5" />
        </button>
      ) : null}
    </div>
  );
}
