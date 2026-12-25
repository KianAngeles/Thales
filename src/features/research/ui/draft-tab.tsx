import Link from "next/link";
import { ResearchPhase, type DraftAssistMode } from "@prisma/client";
import { toPhaseParam } from "@/src/features/research/domain/phases";
import { countSectionWords, sectionTitleLabels } from "@/src/features/research/domain/section-text";
import { groupOutline, partLabel, resolveDraftSelection } from "@/src/features/research/domain/outline-tree";
import { OPENING_PART, type ChapterMenu } from "@/src/features/research/domain/template-parts";
import { ChapterPartControls } from "@/src/features/research/ui/chapter-part-controls";
import type { SectionAssist } from "@/src/features/research/domain/assist-mode";
import type { DraftTabSection } from "@/src/features/research/server/section-draft";
import type { ClaimSourceLabel } from "@/src/features/research/ui/claim-chip";
import { SectionEditor } from "@/src/features/research/ui/section-editor";
import { resolveTimeZone } from "@/src/lib/time/zone";
import { buttonVariants } from "@/src/ui/button";
import { EmptyState } from "@/src/ui/empty-state";

// The Draft tab (R5-8): one section open at a time.
//
// The section list sits above the editor rather than beside it, because the
// editor needs the width for two columns — the student's and the AI's — side
// by side. The open section is a search param, so a reload or a shared link
// lands on it, and only that one section's text is sent to the browser.
//
// **Parts, grouped under their chapters** (piece 2a). Only a part opens in the
// editor; a chapter id opens the chapter's first part, or shows the empty
// chapter with Add part (`resolveDraftSelection`). A part is named with its
// chapter — "Introduction — Background of the Study", or the chapter alone for
// its opening.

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
  initialMode,
  critiquePrice = null,
  remainingCredits,
  allowanceCredits,
  chapterMenus = new Map(),
}: {
  projectId: string;
  /** Chapters and parts, in outline order. */
  sections: DraftTabSection[];
  /** From `?section=`, unchecked: an id not in this project opens the first. */
  selectedSectionId: string | null;
  sourceLabels: Map<string, ClaimSourceLabel>;
  timeZone: string | null;
  /** The assist-mode picker's view of the open section, read on the server. */
  assist: SectionAssist | null;
  initialMode?: DraftAssistMode;
  /** The most a critique of the open section's saved text can cost. Without it, critique can't run. */
  critiquePrice?: number | null;
  remainingCredits: number;
  allowanceCredits: number;
  /** Add-part menus per chapter id, for an empty chapter. */
  chapterMenus?: Map<string, ChapterMenu>;
}) {
  const draftParam = toPhaseParam(ResearchPhase.DRAFT);
  const selection = resolveDraftSelection(sections, selectedSectionId);

  if (!selection) {
    return (
      <EmptyState
        title="No sections to write in yet"
        description="Your writing goes into the sections of your outline, so create the outline first."
        action={
          <Link
            href={`/research/${projectId}?panel=${toPhaseParam(ResearchPhase.OUTLINE)}`}
            className={buttonVariants({ variant: "secondary", size: "sm" })}
          >
            Go to the outline
          </Link>
        }
      />
    );
  }

  const groups = groupOutline(sections);
  const parts = groups.flatMap((group) => group.parts);
  const chapterTitle = new Map(groups.map(({ chapter }) => [chapter.id, chapter.title]));
  const selected = sections.find((section) => section.id === selection.id)!;
  const shown = (part: DraftTabSection) =>
    part.title === OPENING_PART.title ? "Opening" : part.title;
  // Numbered within each chapter: the chapter heading already tells two
  // chapters' openings apart.
  const sectionLabels = new Map(groups.flatMap(({ parts: chapterParts }) => [
    ...sectionTitleLabels(chapterParts.map((part) => ({ id: part.id, title: shown(part) }))),
  ]));

  return (
    <div className="space-y-5">
      {/* The project column lists the parts on a wide screen; this strip is
          the same list wherever that column is a drawer, the panel is a
          sheet over it, or the panel is too narrow to sit beside it. */}
      <nav aria-label="Sections" className="xl:group-data-docked/panel:@[720px]/panel:hidden">
        <ol className="space-y-2">
          {groups.map(({ chapter, parts: chapterParts }) => (
            <li key={chapter.id} className="space-y-1.5">
              <p className="text-label font-medium text-faint">{chapter.title}</p>
              {chapterParts.length === 0 ? (
                <p className="text-meta text-faint">No parts yet</p>
              ) : (
        <ol className="flex flex-wrap gap-1.5">
          {chapterParts.map((section) => {
            const index = parts.indexOf(section);
            const current = section.id === selected.id;
            const words = countSectionWords(section.studentContent);

            return (
              <li key={section.id}>
                <Link
                  href={`/research/${projectId}?panel=${draftParam}&section=${section.id}`}
                  scroll={false}
                  aria-current={current ? "page" : undefined}
                  className={[
                    "inline-flex max-w-full items-center gap-2 rounded-control border px-2.5 py-1.5 text-ui transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    current
                      ? "border-border-stronger bg-active font-medium text-foreground"
                      : "border-border-strong text-muted hover:bg-surface-2 hover:text-foreground",
                  ].join(" ")}
                >
                  <span className="font-mono text-label text-faint">{index + 1}</span>
                  <span className="truncate">{sectionLabels.get(section.id) ?? shown(section)}</span>
                  <span className="shrink-0 font-mono text-label text-faint">
                    {section.wordTarget === null
                      ? `${numberFormat.format(words)} words`
                      : `${numberFormat.format(words)} / ${numberFormat.format(section.wordTarget)}`}
                  </span>
                  {section.aiContent.length > 0 ? (
                    <span
                      title="This section has AI-written text"
                      className="shrink-0 rounded-control border border-dashed border-border-stronger px-1 font-mono text-[10px] text-muted"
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
              )}
            </li>
          ))}
        </ol>
      </nav>

      {selection.kind === "empty-chapter" ? (
        <div id="research-draft-section" className="scroll-mt-16 space-y-3">
          <h2 className="text-wrap-balance font-semibold text-reading text-foreground">{selected.title}</h2>
          <p className="text-ui leading-6 text-muted">This chapter has no parts yet.</p>
          <ChapterPartControls
            projectId={projectId}
            chapterId={selected.id}
            chapterTitle={selected.title}
            menu={chapterMenus.get(selected.id) ?? { menu: [], missingStandard: 0, refresh: null }}
          />
        </div>
      ) : (
      <div id="research-draft-section" className="scroll-mt-16">
        <SectionEditor
          position={{ index: parts.indexOf(selected) + 1, count: parts.length }}
          // Keyed by section, so opening another one starts from its own saved
          // text rather than carrying this one's unsaved state across.
          key={selected.id}
          projectId={projectId}
          section={{
            id: selected.id,
            title: selected.parentId ? partLabel(chapterTitle.get(selected.parentId) ?? "", selected.title) : selected.title,
            wordTarget: selected.wordTarget,
            studentContent: selected.studentContent,
            aiContent: selected.aiContent,
            aiContentMode: selected.aiContentMode,
            aiProvider: selected.aiProvider,
            aiWasBackup: selected.aiWasBackup,
            aiFirstUsed: selected.aiFirstUsedAt
              ? formatDay(selected.aiFirstUsedAt, timeZone)
              : null,
            slot: selected.slot,
            format: selected.format,
            formatOptions: selected.formatOptions,
            aiContentFormat: selected.aiContentFormat,
            aiDiagram: selected.aiDiagram,
          }}
          sources={sourceLabels}
          assist={assist}
          initialMode={initialMode}
          critiquePrice={critiquePrice}
          remainingCredits={remainingCredits}
          allowanceCredits={allowanceCredits}
        />
      </div>
      )}
    </div>
  );
}
