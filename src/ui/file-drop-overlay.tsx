import type { SVGProps } from "react";

function UploadCloudIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M7.5 17.5a4 4 0 0 1-.6-7.95 5 5 0 0 1 9.7-1.9A4.5 4.5 0 0 1 16.5 17.5H7.5Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M12 19v-7M9 14.5 12 11.5 15 14.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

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
        "pointer-events-none fixed inset-0 z-[70] flex items-center justify-center bg-background/80 backdrop-blur-sm transition-opacity duration-150 ease-out",
        active ? "opacity-100" : "opacity-0",
      ].join(" ")}
    >
      <div className="mx-6 flex max-w-sm flex-col items-center gap-3 rounded-[32px] border-2 border-dashed border-primary/50 bg-surface/90 px-10 py-12 text-center shadow-[var(--shadow)]">
        <span className="flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
          <UploadCloudIcon className="size-6" />
        </span>
        <p className="font-serif text-2xl text-foreground">{title}</p>
        {description ? (
          <p className="text-sm leading-6 text-muted">{description}</p>
        ) : null}
      </div>
    </div>
  );
}
