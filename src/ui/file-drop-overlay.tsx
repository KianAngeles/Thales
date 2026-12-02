import { UploadCloudIcon } from "@/src/ui/icons";

type FileDropOverlayProps = {
  active: boolean;
  title: string;
  description?: string;
};

export function FileDropOverlay({ active, title, description }: FileDropOverlayProps) {
  return (
    <div
      aria-hidden={!active}
      className={[
        "pointer-events-none fixed inset-0 z-[70] flex items-center justify-center bg-background/90 transition-opacity duration-150 ease-out",
        active ? "opacity-100" : "opacity-0",
      ].join(" ")}
    >
      <div className="mx-6 flex max-w-sm flex-col items-center gap-3 rounded-dialog border border-dashed border-border-stronger bg-surface px-10 py-12 text-center">
        <span className="flex size-10 items-center justify-center rounded-panel border border-border-strong bg-background text-foreground">
          <UploadCloudIcon className="size-6" />
        </span>
        <p className="text-title font-semibold text-foreground">{title}</p>
        {description ? (
          <p className="text-ui leading-6 text-muted">{description}</p>
        ) : null}
      </div>
    </div>
  );
}
