import type { SVGProps } from "react";
import { WarningIcon } from "@/app/_components/study-partner/icons";

// Fallback replies are never silent. A reply that did not come from Gemini
// says so, and a reply where a PDF was in context but the answering model
// could only read its extracted text says so more loudly, because that is
// the case most likely to be subtly wrong.

const providerLabels: Record<string, string> = {
  GEMINI: "Gemini",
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

type ReplyProviderBadgeProps = {
  provider?: string | null;
  model?: string | null;
  degradedGrounding?: boolean;
  /**
   * The model the student actually asked for. Without it every non-Gemini
   * reply reads as an apology, which is wrong once choosing one is a setting:
   * "because Gemini was unavailable" is false when Groq was the request.
   */
  preferredProvider?: string | null;
};

export function ReplyProviderBadge({
  provider,
  model,
  degradedGrounding = false,
  preferredProvider = "GEMINI",
}: ReplyProviderBadgeProps) {
  if (!provider) {
    return null;
  }

  const answeredAsAsked = provider === preferredProvider;
  // Gemini answering a student who never changed the setting is the default
  // path, and labelling it would put a badge under every reply in the app for
  // no information. Any other combination is worth a line: a model you chose
  // deserves to be named, and one you did not choose has to be.
  const isUnchangedDefault = answeredAsAsked && provider === "GEMINI";

  if (isUnchangedDefault && !degradedGrounding) {
    return null;
  }

  const providerLabel =
    providerLabels[provider] ?? (answeredAsAsked ? "your model" : "a backup model");

  if (degradedGrounding) {
    return (
      <p
        title={model ? `Answered by ${providerLabel} (${model})` : undefined}
        className="mt-3 flex max-w-xl items-start gap-2 rounded-2xl border border-warning/40 bg-warning/10 px-3 py-2 text-[11px] font-medium leading-5 text-warning"
      >
        <WarningIcon className="mt-0.5 size-3.5 shrink-0" />
        <span>
          {answeredAsAsked
            ? `${providerLabel} read the PDF's extracted text, not the file itself, so details that depend on layout or images may be missing.`
            : `Answered by ${providerLabel} because ${providerLabels[String(preferredProvider)] ?? "your chosen model"} was unavailable. It read the PDF's extracted text, not the file itself, so details that depend on layout or images may be missing.`}
        </span>
      </p>
    );
  }

  // The model the student asked for, doing its job. Named without the backup
  // icon or the word "backup": nothing went wrong here, and dressing a
  // deliberate choice as a degradation is the thing this badge used to do.
  if (answeredAsAsked) {
    return (
      <p
        title={model ? `Answered by ${providerLabel} (${model})` : undefined}
        className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-surface-strong px-2.5 py-1 text-[11px] font-medium text-muted"
      >
        {`Answered by ${providerLabel}`}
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
