import type { SVGProps } from "react";

// Fallback replies are never silent. A reply that did not come from Gemini
// says so, and a reply where a PDF was in context but the answering model
// could only read its extracted text says so more loudly, because that is
// the case most likely to be subtly wrong.

const providerLabels: Record<string, string> = {
  GROQ: "Groq",
  OPENROUTER: "OpenRouter",
};

function BackupIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M20 12a8 8 0 1 1-2.6-5.9M20 4v4h-4"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function WarningIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M12 9v4m0 3h.01M10.3 4.3 2.6 17.7A2 2 0 0 0 4.3 21h15.4a2 2 0 0 0 1.7-3.3L13.7 4.3a2 2 0 0 0-3.4 0Z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

type ReplyProviderBadgeProps = {
  provider?: string | null;
  model?: string | null;
  degradedGrounding?: boolean;
};

export function ReplyProviderBadge({
  provider,
  model,
  degradedGrounding = false,
}: ReplyProviderBadgeProps) {
  if (!provider || provider === "GEMINI") {
    return null;
  }

  const providerLabel = providerLabels[provider] ?? "a backup model";

  if (degradedGrounding) {
    return (
      <p
        title={model ? `Answered by ${providerLabel} (${model})` : undefined}
        className="mt-3 flex max-w-xl items-start gap-2 rounded-2xl border border-warning/40 bg-warning/10 px-3 py-2 text-[11px] font-medium leading-5 text-warning"
      >
        <WarningIcon className="mt-0.5 size-3.5 shrink-0" />
        <span>
          {`Answered by ${providerLabel} because Gemini was unavailable. It read the PDF's extracted text, not the file itself, so details that depend on layout or images may be missing.`}
        </span>
      </p>
    );
  }

  return (
    <p
      title={model ? `Answered by ${providerLabel} (${model})` : undefined}
      className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-surface-strong px-2.5 py-1 text-[11px] font-medium text-muted"
    >
      <BackupIcon className="size-3.5 shrink-0" />
      {`Answered by backup model (${providerLabel})`}
    </p>
  );
}
