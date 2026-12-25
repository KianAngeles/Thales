import { useId } from "react";
import type { AiProvider, DraftAssistMode } from "@prisma/client";
import { writtenByLine } from "@/src/features/research/domain/written-by";
import { countSectionWords } from "@/src/features/research/domain/section-text";
import type { ClaimSourceLabel } from "@/src/features/research/ui/claim-chip";
import { SectionProse } from "@/src/features/research/ui/section-prose";

// A section's AI text, unmistakably the AI's (R5-8, R5-9).
//
// Read-only, in its own tinted, dashed panel under a heading naming the AI
// ("Written by AI" when none was recorded),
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

export function AiContentBlock({
  projectId,
  aiContent,
  aiContentMode,
  aiProvider,
  aiWasBackup,
  aiFirstUsed,
  sources,
}: {
  projectId: string;
  aiContent: string;
  /** Which mode wrote the current text: a scaffold or a draft. */
  aiContentMode: DraftAssistMode | null;
  aiProvider?: AiProvider | null;
  aiWasBackup?: boolean | null;
  /** When AI first wrote here, formatted on the server in the student's zone. */
  aiFirstUsed: string | null;
  /** Every source in this project: what a citation may resolve to. */
  sources: Map<string, ClaimSourceLabel>;
}) {
  const headingId = useId();
  const words = countSectionWords(aiContent);
  const modeLabel = aiContentMode ? AI_MODE_LABELS[aiContentMode] : undefined;

  return (
    <section aria-labelledby={headingId} className="min-w-0 space-y-2.5 px-5 py-[18px]">
      <div className="flex min-h-5 flex-wrap items-center gap-2">
        <h3 id={headingId} className="text-meta font-medium text-faint">
          {writtenByLine({ provider: aiContent.length > 0 ? aiProvider : null, wasBackup: aiWasBackup }) ?? "Written by AI"}
        </h3>
        {modeLabel ? (
          <span className="flex h-[18px] items-center rounded-control border border-border-stronger px-1.5 font-mono text-[10px] text-muted">
            {modeLabel}
          </span>
        ) : null}
      </div>

      <div className="rounded-panel border border-dashed border-border-stronger px-4 py-3.5">
        {aiContent.length > 0 ? (
          <div className="whitespace-pre-wrap break-words text-ui leading-[1.65] text-muted">
            <SectionProse projectId={projectId} text={aiContent} sources={sources} />
          </div>
        ) : (
          <p className="text-ui text-faint">
            {aiFirstUsed
              ? "No AI text is in this section now."
              : "No AI text has been generated for this section."}
          </p>
        )}
      </div>

      <div className="space-y-1 text-label text-faint">
        {aiContent.length > 0 ? (
          <p>
            <span className="tabular-nums">
              {`${numberFormat.format(words)} ${words === 1 ? "word" : "words"}`}
            </span>
            , not counted toward your target. It stays here, apart from your writing.
          </p>
        ) : (
          <p>Stays separate from your writing.</p>
        )}
        {aiFirstUsed ? (
          <p>
            {`AI first wrote in this section on ${aiFirstUsed}. That date stays on the section's record.`}
          </p>
        ) : null}
      </div>
    </section>
  );
}
