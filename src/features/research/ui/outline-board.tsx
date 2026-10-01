import {
  readSectionBrief,
  unassignedSourceIds,
  wordTargetSummary,
} from "@/src/features/research/domain/outline";
import type { OutlineSection } from "@/src/features/research/server/sections";
import { BriefEditor } from "@/src/features/research/ui/brief-editor";
import type { ClaimSourceLabel } from "@/src/features/research/ui/claim-chip";
import { SectionBriefCard } from "@/src/features/research/ui/section-brief-card";
import { SectionRow } from "@/src/features/research/ui/section-row";
import type { AssignableNoteRow } from "@/src/features/research/ui/note-assignment";
import { OutlineControls } from "@/src/features/research/ui/outline-panel";
import type { AssignableSourceRow } from "@/src/features/research/ui/source-assignment";
import { UnassignedWarnings } from "@/src/features/research/ui/unassigned-warnings";
import { Card } from "@/src/ui/card";

// The Outline tab, assembled on the server.
//
// The ordering follows the Synthesis tab's argument: what costs nothing comes
// first. The structure and the coverage flags are derived from rows already
// fetched — no AI call, no second query — and the metered control sits above them
// stating its price.
//
// Every brief is read through `readSectionBrief` rather than cast, so a malformed
// Json row renders as a section without a brief instead of throwing during a
// server render.

export function OutlineBoard({
  projectId,
  sections,
  sources,
  notes,
  sourceLabels,
  qualifyingSourceIds,
  hasResearchQuestion,
  hasSynthesis,
  wordTarget,
  remainingCredits,
  allowanceCredits,
}: {
  projectId: string;
  sections: OutlineSection[];
  sources: AssignableSourceRow[];
  /** Every note in the project. Filing one moves it, so each row needs them all. */
  notes: AssignableNoteRow[];
  sourceLabels: Map<string, ClaimSourceLabel>;
  qualifyingSourceIds: string[];
  hasResearchQuestion: boolean;
  hasSynthesis: boolean;
  /** The project's suggested total, for the word-target strip. */
  wordTarget: number;
  remainingCredits: number;
  allowanceCredits: number;
}) {
  const orderedIds = sections.map((section) => section.id);
  const briefs = new Map(
    sections.map((section) => [section.id, readSectionBrief(section.brief)]),
  );

  const briefCount = [...briefs.values()].filter((brief) => brief !== null).length;
  const editedBriefCount = sections.filter(
    (section) => section.briefEditedAt !== null,
  ).length;

  const unsupported = sections
    .filter((section) => section.sourceIds.length === 0)
    .map((section) => ({ id: section.id, title: section.title }));

  const unassigned = unassignedSourceIds(
    sources.map((source) => source.id),
    sections,
  ).map((id) => ({
    id,
    label: sourceLabels.get(id)?.label ?? "Untitled source",
  }));

  // Summed from the sections rather than stored: the total a student is held to
  // is the one their own targets add up to, and a stored figure would drift from
  // it the first time they changed one.
  const targets = wordTargetSummary(sections);

  return (
    <div className="space-y-8">
      <OutlineControls
        projectId={projectId}
        sectionCount={sections.length}
        briefCount={briefCount}
        editedBriefCount={editedBriefCount}
        qualifyingCount={qualifyingSourceIds.length}
        hasResearchQuestion={hasResearchQuestion}
        hasSynthesis={hasSynthesis}
        remainingCredits={remainingCredits}
        allowanceCredits={allowanceCredits}
      />

      {sections.length === 0 ? (
        <Card tone="quiet">
          <p className="text-sm leading-7 text-muted">
            No sections yet. Creating the outline lays out the chapters your
            template calls for, with a word target apportioned across them. It
            costs nothing, and you can rename, reorder, add and delete sections
            afterwards.
          </p>
        </Card>
      ) : (
        <>
          <Card tone="quiet" className="space-y-3">
            <UnassignedWarnings
              projectId={projectId}
              unsupportedSections={unsupported}
              unassignedSources={unassigned}
              totalSections={sections.length}
            />

            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 border-t border-border/60 pt-3 text-xs text-muted">
              <span className="font-semibold uppercase tracking-[0.16em]">
                Word targets
              </span>
              <span>
                {`${targets.total.toLocaleString()} across ${sections.length} section${sections.length === 1 ? "" : "s"}`}
              </span>
              {targets.untargeted > 0 ? (
                <>
                  <span aria-hidden className="text-muted/50">
                    ·
                  </span>
                  <span>
                    {`${targets.untargeted} without a target, not counted`}
                  </span>
                </>
              ) : null}
              <span aria-hidden className="text-muted/50">
                ·
              </span>
              {/* A suggestion, and named as one. Nothing stores this number, so
                  presenting it as a requirement would be presenting our guess as
                  the student's commitment. */}
              <span>
                {`a ${wordTarget.toLocaleString()}-word paper is typical at this level`}
              </span>
            </div>
          </Card>

          <ul className="space-y-4">
            {sections.map((section) => {
              const brief = briefs.get(section.id) ?? null;

              return (
                <li key={section.id}>
                  <SectionRow
                    projectId={projectId}
                    section={{
                      id: section.id,
                      title: section.title,
                      order: section.order,
                      wordTarget: section.wordTarget,
                      sourceIds: section.sourceIds,
                    }}
                    orderedIds={orderedIds}
                    sources={sources}
                    notes={notes}
                    hasBrief={brief !== null}
                    briefEdited={section.briefEditedAt !== null}
                    hasSynthesis={hasSynthesis}
                  >
                    {brief ? (
                      <BriefEditor
                        projectId={projectId}
                        sectionId={section.id}
                        brief={brief}
                        sources={sourceLabels}
                        briefEdited={section.briefEditedAt !== null}
                      >
                        <SectionBriefCard
                          projectId={projectId}
                          brief={brief}
                          sources={sourceLabels}
                        />
                      </BriefEditor>
                    ) : (
                      <p className="text-sm leading-7 text-muted">
                        No brief yet. Write one for this section alone, or
                        generate every brief together from the panel above.
                      </p>
                    )}
                  </SectionRow>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
