import { WarningIcon } from "@/src/features/study-partner/ui/icons";

/**
 * Which model wrote a reply, said quietly under it. A reply from a backup
 * model says so in words, and a reply that only read a PDF's extracted text
 * gets an amber note, because that changes what the answer could see.
 */

const providerLabels: Record<string, string> = {
  GEMINI: "Gemini",
  GROQ: "Groq",
  OPENROUTER: "OpenRouter",
};

/**
 * "gemini-3.5-flash-lite" → "Gemini 3.5 Flash Lite". A model id is a slug, and the
 * label is read, not parsed; the raw id stays in the tooltip.
 */
export function formatModelName(model: string): string {
  const name = model.split("/").pop()!.replace(/:[a-z]+$/i, "");

  return name
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((word) => (/^[a-z]/.test(word) ? word[0].toUpperCase() + word.slice(1) : word))
    .join(" ");
}

type ReplyProviderProps = {
  provider?: string | null;
  model?: string | null;
  degradedGrounding?: boolean;
  preferredProvider?: string | null;
};

export function describeReplyProvider({
  provider,
  model,
  preferredProvider = "GEMINI",
}: ReplyProviderProps): { label: string; title: string } | null {
  if (!provider) {
    return null;
  }

  const answeredAsAsked = provider === preferredProvider;
  const providerLabel =
    providerLabels[provider] ?? (answeredAsAsked ? "Your model" : "A backup model");
  const name = model ? formatModelName(model) : providerLabel;
  const title = model ? `Answered by ${providerLabel} (${model})` : `Answered by ${providerLabel}`;

  return answeredAsAsked
    ? { label: name, title }
    : { label: `Backup model · ${name}`, title: `${title} because your chosen model was unavailable` };
}

/** The small mono line under a reply: the model's name, and nothing else. */
export function ReplyProviderLabel(props: ReplyProviderProps & { suffix?: string }) {
  const described = describeReplyProvider(props);

  if (!described) {
    return null;
  }

  return (
    <span title={described.title} className="min-w-0 truncate font-mono text-label text-faint">
      {described.label}
      {props.suffix ? ` · ${props.suffix}` : null}
    </span>
  );
}

export function DegradedGroundingNote({
  provider,
  degradedGrounding = false,
  preferredProvider = "GEMINI",
}: ReplyProviderProps) {
  if (!provider || !degradedGrounding) {
    return null;
  }

  const answeredAsAsked = provider === preferredProvider;
  const providerLabel =
    providerLabels[provider] ?? (answeredAsAsked ? "your model" : "a backup model");

  return (
    <p className="flex max-w-xl items-start gap-2 rounded-panel border border-warning/45 px-3 py-2 text-meta text-warning">
      <WarningIcon className="mt-0.5 size-3.5 shrink-0" />
      <span>
        {answeredAsAsked
          ? `${providerLabel} read the PDF's extracted text, not the file itself, so details that depend on layout or images may be missing.`
          : `Answered by ${providerLabel} because ${providerLabels[String(preferredProvider)] ?? "your chosen model"} was unavailable. It read the PDF's extracted text, not the file itself, so details that depend on layout or images may be missing.`}
      </span>
    </p>
  );
}

/** Label and note together, for the floating helper's narrower replies. */
export function ReplyProviderBadge(props: ReplyProviderProps) {
  if (!props.provider) {
    return null;
  }

  return (
    <div className="mt-2 flex flex-col items-start gap-2">
      <ReplyProviderLabel {...props} />
      <DegradedGroundingNote {...props} />
    </div>
  );
}
