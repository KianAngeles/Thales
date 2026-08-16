import type { SVGProps } from "react";

// Saved study material outlives the request that made it, so where it came
// from is worth stating. A quiz gets the loudest treatment: a wrong answer
// key teaches something false, and the student cannot catch it because
// they are the one learning the material.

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

type GenerationProvenanceProps = {
  provider?: string | null;
  degradedGrounding?: boolean;
  /** Quizzes get the stronger wording because a wrong key misleads. */
  kind: "summary" | "flashcards" | "quiz";
};

const kindNouns = {
  summary: "This summary",
  flashcards: "These flashcards",
  quiz: "This quiz",
} as const;

const kindVerbs = {
  summary: "was",
  flashcards: "were",
  quiz: "was",
} as const;

export function GenerationProvenance({
  provider,
  degradedGrounding = false,
  kind,
}: GenerationProvenanceProps) {
  if (!provider) {
    return null;
  }

  // Gemini normally reads the source file itself, so it needs no note — but
  // it cannot when the material spans a whole collection, and a quiz written
  // from extracted text deserves saying so no matter who wrote it.
  if (provider === "GEMINI") {
    if (!degradedGrounding) {
      return null;
    }

    return (
      <p className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-surface-strong px-2.5 py-1 text-xs font-medium text-muted">
        <BackupIcon className="size-3.5 shrink-0" />
        {`${kindNouns[kind]} ${kindVerbs[kind]} written from extracted text rather than the source files themselves.`}
      </p>
    );
  }

  const providerLabel = providerLabels[provider] ?? "a backup model";

  if (kind === "quiz") {
    return (
      <p className="mt-4 flex max-w-2xl items-start gap-2 rounded-2xl border border-warning/40 bg-warning/10 px-3.5 py-2.5 text-xs font-medium leading-5 text-warning">
        <WarningIcon className="mt-0.5 size-4 shrink-0" />
        <span>
          {`Unverified answer key. ${providerLabel} wrote this quiz because Gemini was unavailable${
            degradedGrounding ? ", reading the PDF's extracted text rather than the file itself" : ""
          }. Double-check anything that surprises you, and regenerate once Gemini is back.`}
        </span>
      </p>
    );
  }

  return (
    <p className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-surface-strong px-2.5 py-1 text-xs font-medium text-muted">
      <BackupIcon className="size-3.5 shrink-0" />
      {`${kindNouns[kind]} ${kindVerbs[kind]} written by ${providerLabel}${
        degradedGrounding ? " from extracted text, not the PDF itself" : ""
      }.`}
    </p>
  );
}
