import {
  readSectionBrief,
  unassignedSourceIds,
  wordTargetSummary,
} from "@/src/features/research/domain/outline";
import type { ResearchTemplate } from "@prisma/client";
import {
  groupOutline,
  moveChapter,
  movePart,
  partLabel,
} from "@/src/features/research/domain/outline-tree";
import {
  chapterMenu,
  OPENING_PART,
  type PartContext,
} from "@/src/features/research/domain/template-parts";
import type { OutlineSection } from "@/src/features/research/server/sections";
import { ChapterPartControls } from "@/src/features/research/ui/chapter-part-controls";
import { readAiProvider } from "@/src/features/research/domain/written-by";
import { BriefEditor } from "@/src/features/research/ui/brief-editor";
import type { ClaimSourceLabel } from "@/src/features/research/ui/claim-chip";
import { SectionBriefCard } from "@/src/features/research/ui/section-brief-card";
import type { OutlinePrices } from "@/src/features/research/server/prices";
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
//
// **Chapters with their parts beneath** (piece 2a). Briefs, the word-target
// strip and the brief count are per chapter; writing, sources and notes are per
// part, so the coverage flags look at parts only.

export function OutlineBoard({
  projectId,
  template,
  partContext,
  sections,
  partWords,
  sources,
  notes,
  sourceLabels,
  qualifyingSourceIds,
  hasResearchQuestion,
  hasSynthesis,
  wordTarget,
  prices = null,
  remainingCredits,
  allowanceCredits,
}: {
  projectId: string;
  template: ResearchTemplate;
  /** What decides a chapter's starting parts: the Question phase's hypothesis and questions. */
  partContext: PartContext;
  sections: OutlineSection[];
  /** The student's own words per part — for chapter totals and the delete warning. */
  partWords: Map<string, number>;
  sources: AssignableSourceRow[];
  /** Every note in the project. Filing one moves it, so each row needs them all. */
  notes: AssignableNoteRow[];
  sourceLabels: Map<string, ClaimSourceLabel>;
  qualifyingSourceIds: string[];
  hasResearchQuestion: boolean;
  hasSynthesis: boolean;
  /** The project's suggested total, for the word-target strip. */
  wordTarget: number;
  /** What the briefs can cost. Null when this tab isn't open: none can be written. */
  prices?: OutlinePrices | null;
  remainingCredits: number;
  allowanceCredits: number;
}) {
  const groups = groupOutline(sections);
  const chapters = groups.map(({ chapter }) => chapter);
  const parts = groups.flatMap((group) => group.parts);
  const briefs = new Map(
    sections.map((section) => [section.id, readSectionBrief(section.brief)]),
  );

  // Briefs are written one per chapter, so the counts are chapters'.
  const briefCount = chapters.filter((chapter) => briefs.get(chapter.id) !== null).length;
  const editedBriefCount = chapters.filter(
    (chapter) => chapter.briefEditedAt !== null,
  ).length;

  // Parts hold the sources; a chapter has none of its own.
  const unsupported = parts
    .filter((part) => part.sourceIds.length === 0)
    .map((part) => {
      const chapter = chapters.find(({ id }) => id === part.parentId);
      return { id: part.id, title: chapter ? partLabel(chapter.title, part.title) : part.title };
    });

  const unassigned = unassignedSourceIds(
    sources.map((source) => source.id),
    parts,
  ).map((id) => ({
    id,
    label: sourceLabels.get(id)?.label ?? "Untitled source",
  }));

  // Summed from the chapters rather than stored: the total a student is held to
  // is the one their own targets add up to, and a stored figure would drift from
  // it the first time they changed one. Chapters, not parts, or every word
  // would count twice.
  const targets = wordTargetSummary(chapters);

  return (
    <div className="space-y-8">
      <OutlineControls
        projectId={projectId}
        sectionCount={chapters.length}
        briefCount={briefCount}
        editedBriefCount={editedBriefCount}
        qualifyingCount={qualifyingSourceIds.length}
        hasResearchQuestion={hasResearchQuestion}
        hasSynthesis={hasSynthesis}
        price={prices?.all ?? null}
        remainingCredits={remainingCredits}
        allowanceCredits={allowanceCredits}
      />

      {sections.length === 0 ? (
        <Card tone="quiet">
          <p className="text-ui leading-7 text-muted">
            No sections yet. Creating the outline lays out the chapters your
            template calls for, each with its standard parts and a word target
            apportioned across them. It costs nothing, and you can rename,
            reorder, add and delete chapters and parts afterwards.
          </p>
        </Card>
      ) : (
        <>
          <Card tone="quiet" className="space-y-3">
            <UnassignedWarnings
              projectId={projectId}
              unsupportedSections={unsupported}
              unassignedSources={unassigned}
              totalSections={parts.length}
            />

            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 border-t border-border pt-3 text-meta text-muted">
              <span className="font-medium">
                Word targets
              </span>
              <span>
                {`${targets.total.toLocaleString()} across ${chapters.length} chapter${chapters.length === 1 ? "" : "s"}`}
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

          <ol className="space-y-6">
            {groups.map(({ chapter, parts: chapterParts }, chapterIndex) => {
              const brief = briefs.get(chapter.id) ?? null;
              const written = chapterParts.filter((part) => (partWords.get(part.id) ?? 0) > 0).length;
              const words = chapterParts.reduce((total, part) => total + (partWords.get(part.id) ?? 0), 0);

              return (
                <li key={chapter.id}>
                  <section aria-labelledby={`chapter-${chapter.id}`} className="space-y-3">
                    <SectionRow
                      projectId={projectId}
                      kind="chapter"
                      number={String(chapterIndex + 1)}
                      section={{
                        id: chapter.id,
                        title: chapter.title,
                        order: chapter.order,
                        wordTarget: chapter.wordTarget,
                        // The chapter's brief grounds on its parts' sources.
                        sourceIds: [...new Set(chapterParts.flatMap((part) => part.sourceIds))],
                      }}
                      moveUp={moveChapter(sections, chapter.id, -1)}
                      moveDown={moveChapter(sections, chapter.id, 1)}
                      deleteSummary={{ parts: chapterParts.length, withWriting: written }}
                      sources={sources}
                      notes={notes}
                      hasBrief={brief !== null}
                      briefEdited={chapter.briefEditedAt !== null}
                      hasSynthesis={hasSynthesis}
                      briefPrice={prices?.briefs[chapter.id] ?? null}
                    >
                      <p className="text-meta text-muted">
                        {`${words.toLocaleString()} words written across ${chapterParts.length} part${chapterParts.length === 1 ? "" : "s"}`}
                      </p>
                      {brief ? (
                        <BriefEditor
                          projectId={projectId}
                          sectionId={chapter.id}
                          brief={brief}
                          sources={sourceLabels}
                          briefEdited={chapter.briefEditedAt !== null}
                          named={readAiProvider(chapter.briefProvider) !== null}
                        >
                          <SectionBriefCard
                            projectId={projectId}
                            brief={brief}
                            sources={sourceLabels}
                            provider={chapter.briefProvider}
                            wasBackup={chapter.briefWasBackup}
                            edited={chapter.briefEditedAt !== null}
                          />
                        </BriefEditor>
                      ) : (
                        <p className="text-ui leading-7 text-muted">
                          No brief yet. Write one for this chapter alone, or
                          generate every chapter&apos;s brief together from the
                          panel above. Its parts draft with it.
                        </p>
                      )}
                    </SectionRow>

                    <div className="space-y-3 border-l border-border pl-4 sm:ml-6">
                      {chapterParts.length === 0 ? (
                        <p className="text-ui leading-6 text-muted">This chapter has no parts yet.</p>
                      ) : (
                        <ol className="space-y-3">
                          {chapterParts.map((part, partIndex) => {
                            const partBrief = briefs.get(part.id) ?? null;
                            const label = part.title === OPENING_PART.title ? "Opening" : part.title;

                            return (
                              <li key={part.id}>
                                <SectionRow
                                  projectId={projectId}
                                  number={`${chapterIndex + 1}.${partIndex + 1}`}
                                  label={label}
                                  moveLabel={`${chapter.title} — ${label}`}
                                  section={{
                                    id: part.id,
                                    title: part.title,
                                    order: part.order,
                                    wordTarget: part.wordTarget,
                                    sourceIds: part.sourceIds,
                                  }}
                                  moveUp={movePart(sections, part.id, -1)}
                                  moveDown={movePart(sections, part.id, 1)}
                                  sources={sources}
                                  notes={notes}
                                  hasBrief={partBrief !== null}
                                  briefEdited={part.briefEditedAt !== null}
                                  hasSynthesis={hasSynthesis}
                                  briefPrice={prices?.briefs[part.id] ?? null}
                                >
                                  {partBrief ? (
                                    <BriefEditor
                                      projectId={projectId}
                                      sectionId={part.id}
                                      brief={partBrief}
                                      sources={sourceLabels}
                                      briefEdited={part.briefEditedAt !== null}
                                      named={readAiProvider(part.briefProvider) !== null}
                                    >
                                      <SectionBriefCard
                                        projectId={projectId}
                                        brief={partBrief}
                                        sources={sourceLabels}
                                        provider={part.briefProvider}
                                        wasBackup={part.briefWasBackup}
                                        edited={part.briefEditedAt !== null}
                                      />
                                    </BriefEditor>
                                  ) : (
                                    <p className="text-ui leading-6 text-muted">
                                      Drafts with the chapter&apos;s brief. Write one for this part
                                      alone if it needs its own.
                                    </p>
                                  )}
                                </SectionRow>
                              </li>
                            );
                          })}
                        </ol>
                      )}

                      <ChapterPartControls
                        projectId={projectId}
                        chapterId={chapter.id}
                        chapterTitle={chapter.title}
                        menu={chapterMenu(template, chapter.slot, chapterParts, partContext)}
                      />
                    </div>
                  </section>
                </li>
              );
            })}
          </ol>
        </>
      )}
    </div>
  );
}
