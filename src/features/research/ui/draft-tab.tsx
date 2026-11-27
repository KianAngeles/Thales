import Link from "next/link";
import { ResearchPhase, type DraftAssistMode } from "@prisma/client";
import { toPhaseParam } from "@/src/features/research/domain/phases";
import { countSectionWords } from "@/src/features/research/domain/section-text";
import type { SectionAssist } from "@/src/features/research/domain/assist-mode";
import type { DraftTabSection } from "@/src/features/research/server/section-draft";
import type { ClaimSourceLabel } from "@/src/features/research/ui/claim-chip";
import { SectionEditor } from "@/src/features/research/ui/section-editor";
import { resolveTimeZone } from "@/src/lib/time/zone";
import { buttonVariants } from "@/src/ui/button";
import { Card } from "@/src/ui/card";

// The Draft tab (R5-8): one section open at a time.
//
// The section list sits above the editor rather than beside it, because the
// editor needs the width for two columns — the student's and the AI's — side
// by side. The open section is a search param, so a reload or a shared link
// lands on it, and only that one section's text is sent to the browser.

const numberFormat = new Intl.NumberFormat("en-US");

/** The day, in the student's own zone: formatted here so the client cannot disagree. */
function formatDay(value: Date, timeZone: string | null): string {
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeZone: resolveTimeZone(timeZone),
  }).format(value);
}

export function DraftTab({
  projectId,
  sections,
  selectedSectionId,
  sourceLabels,
  timeZone,
  assist,
  previewMode,
  remainingCredits,
  allowanceCredits,
}: {
  projectId: string;
  sections: DraftTabSection[];
  /** From `?section=`, unchecked: an id not in this project opens the first. */
  selectedSectionId: string | null;
  sourceLabels: Map<string, ClaimSourceLabel>;
  timeZone: string | null;
  /** The assist-mode picker's view of the open section, read on the server. */
  assist: SectionAssist | null;
  previewMode?: DraftAssistMode;
  remainingCredits: number;
  allowanceCredits: number;
}) {
  const draftParam = toPhaseParam(ResearchPhase.DRAFT);

  if (sections.length === 0) {
    return (
      <Card tone="quiet" className="space-y-4">
        <p className="text-sm leading-7 text-muted">
          No sections to write in yet. Your writing goes into the sections of
          your outline, so create the outline first.
        </p>
        <Link
          href={`/research/${projectId}?tab=${toPhaseParam(ResearchPhase.OUTLINE)}`}
          className={buttonVariants({ variant: "secondary", size: "sm" })}
        >
          Go to the outline
        </Link>
      </Card>
    );
  }

  const selected =
    sections.find((section) => section.id === selectedSectionId) ?? sections[0];

  return (
    <div className="space-y-8">
      <nav aria-label="Sections">
        <ol className="flex flex-wrap gap-2">
          {sections.map((section, index) => {
            const current = section.id === selected.id;
            const words = countSectionWords(section.studentContent);

            return (
              <li key={section.id}>
                <Link
                  href={`/research/${projectId}?tab=${draftParam}&section=${section.id}`}
                  scroll={false}
                  aria-current={current ? "page" : undefined}
                  className={[
                    "inline-flex max-w-full items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    current
                      ? "border-primary/35 bg-primary/10 font-semibold text-primary"
                      : "border-border bg-surface text-foreground hover:border-primary/30 hover:bg-surface-strong",
                  ].join(" ")}
                >
                  <span className="tabular-nums text-muted">{index + 1}</span>
                  <span className="truncate">{section.title}</span>
                  <span className="shrink-0 text-xs font-normal tabular-nums text-muted">
                    {section.wordTarget === null
                      ? `${numberFormat.format(words)} words`
                      : `${numberFormat.format(words)} / ${numberFormat.format(section.wordTarget)}`}
                  </span>
                  {section.aiContent.length > 0 ? (
                    <span
                      title="This section has AI-written text"
                      className="shrink-0 rounded-full border border-dashed border-accent/60 px-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted"
                    >
                      AI
                      <span className="sr-only"> text in this section</span>
                    </span>
                  ) : null}
                </Link>
              </li>
            );
          })}
        </ol>
      </nav>

      <div id="research-draft-section" className="scroll-mt-6">
        <SectionEditor
          // Keyed by section, so opening another one starts from its own saved
          // text rather than carrying this one's unsaved state across.
          key={selected.id}
          projectId={projectId}
          section={{
            id: selected.id,
            title: selected.title,
            wordTarget: selected.wordTarget,
            studentContent: selected.studentContent,
            aiContent: selected.aiContent,
            aiContentMode: selected.aiContentMode,
            aiFirstUsed: selected.aiFirstUsedAt
              ? formatDay(selected.aiFirstUsedAt, timeZone)
              : null,
          }}
          sources={sourceLabels}
          assist={assist}
          previewMode={previewMode}
          remainingCredits={remainingCredits}
          allowanceCredits={allowanceCredits}
        />
      </div>
    </div>
  );
}
