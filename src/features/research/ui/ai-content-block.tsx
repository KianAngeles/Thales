import { useId, type SVGProps } from "react";
import type { DraftAssistMode } from "@prisma/client";
import { countSectionWords } from "@/src/features/research/domain/section-text";
import type { ClaimSourceLabel } from "@/src/features/research/ui/claim-chip";
import { SectionProse } from "@/src/features/research/ui/section-prose";
import { Badge } from "@/src/ui/badge";

// A section's AI text, unmistakably the AI's (R5-8, R5-9).
//
// Read-only, in its own tinted, dashed panel under a "Written by AI" heading,
// with the mode that wrote it — Draft or Scaffold, the words §7 uses — and the
// date AI first wrote in the section, which the database keeps for good. Its
// words are counted here and never toward the student's target. Nothing in
// this block can move the AI's text into the student's column.

/** Fixed rather than the browser's locale, so server and client render alike. */
const numberFormat = new Intl.NumberFormat("en-US");

/** What the current aiContent is, in the words §7 uses for it. */
const AI_MODE_LABELS: Partial<Record<DraftAssistMode, string>> = {
  STRUCTURE: "Scaffold",
  DRAFT: "Draft",
};

function SparkIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M12 3.5c.5 4.3 2.2 6 6.5 6.5-4.3.5-6 2.2-6.5 6.5-.5-4.3-2.2-6-6.5-6.5 4.3-.5 6-2.2 6.5-6.5ZM18.5 15.5c.2 1.6.9 2.3 2.5 2.5-1.6.2-2.3.9-2.5 2.5-.2-1.6-.9-2.3-2.5-2.5 1.6-.2 2.3-.9 2.5-2.5Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function AiContentBlock({
  projectId,
  aiContent,
  aiContentMode,
  aiFirstUsed,
  sources,
}: {
  projectId: string;
  aiContent: string;
  /** Which mode wrote the current text: a scaffold or a draft. */
  aiContentMode: DraftAssistMode | null;
  /** When AI first wrote here, formatted on the server in the student's zone. */
  aiFirstUsed: string | null;
  /** Every source in this project: what a citation may resolve to. */
  sources: Map<string, ClaimSourceLabel>;
}) {
  const headingId = useId();
  const words = countSectionWords(aiContent);
  const modeLabel = aiContentMode ? AI_MODE_LABELS[aiContentMode] : undefined;

  return (
    <section aria-labelledby={headingId} className="min-w-0 space-y-3">
      <div className="flex min-h-10 flex-wrap items-center gap-2">
        <SparkIcon className="size-4 shrink-0 text-accent" />
        <h3
          id={headingId}
          className="font-sans text-sm font-semibold tracking-normal text-foreground"
        >
          Written by AI
        </h3>
        {modeLabel ? (
          <Badge size="sm" tone="neutral">
            {modeLabel}
          </Badge>
        ) : null}
      </div>

      <div className="rounded-[24px] border border-dashed border-accent/50 bg-accent/[0.07] px-4 py-3">
        {aiContent.length > 0 ? (
          <div className="whitespace-pre-wrap break-words text-sm leading-7 text-foreground">
            <SectionProse projectId={projectId} text={aiContent} sources={sources} />
          </div>
        ) : (
          <p className="text-sm leading-7 text-muted">
            {aiFirstUsed
              ? "No AI text is in this section now."
              : "No AI text has been generated for this section."}
          </p>
        )}
      </div>

      <div className="space-y-1 text-xs leading-5 text-muted">
        {aiContent.length > 0 ? (
          <p>
            <span className="tabular-nums">
              {`${numberFormat.format(words)} ${words === 1 ? "word" : "words"}`}
            </span>
            , not counted toward your target. It stays here, apart from your writing.
          </p>
        ) : null}
        {aiFirstUsed ? (
          <p>
            {`AI first wrote in this section on ${aiFirstUsed}. That date stays on the section's record.`}
          </p>
        ) : null}
      </div>
    </section>
  );
}
