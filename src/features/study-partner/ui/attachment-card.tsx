import {
  UploadBar,
  uploadStepText,
  type FormUploadStep,
} from "@/src/features/documents/ui/upload-progress";
import {
  DocumentIcon,
  SpinnerIcon,
  XIcon,
} from "@/src/features/study-partner/ui/icons";

type AttachmentCardProps = {
  title: string;
  subtitle?: string;
  loading?: boolean;
  /** How far the upload is, while `loading`. */
  step?: FormUploadStep | null;
  onRemove?: () => void;
};

export function AttachmentCard({
  title,
  subtitle = "PDF",
  loading = false,
  step = null,
  onRemove,
}: AttachmentCardProps) {
  return (
    <div className="flex max-w-60 items-center gap-2.5 rounded-panel border border-border-strong bg-surface-2 px-2.5 py-2">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-control border border-border-strong text-muted">
        {loading ? (
          <SpinnerIcon className="size-4 animate-spin" />
        ) : (
          <DocumentIcon className="size-4" />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-ui font-medium text-foreground">{title}</p>
        <p className="text-label tabular-nums text-faint">
          {step ? uploadStepText(step) : loading ? "Uploading..." : subtitle}
        </p>
        {step ? <UploadBar step={step} className="mt-1" /> : null}
      </div>
      {onRemove ? (
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${title} attachment`}
          className="flex size-6 shrink-0 items-center justify-center rounded-row text-muted transition-colors hover:bg-active hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <XIcon className="size-3.5" />
        </button>
      ) : null}
    </div>
  );
}
