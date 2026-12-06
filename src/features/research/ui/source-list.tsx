import { MAX_SOURCES_PER_PROJECT } from "@/src/features/research/domain/limits";
import { ProjectSourceUpload } from "@/src/features/research/ui/add-source-dialog";
import { ScholarSearch } from "@/src/features/research/ui/scholar-search";
import { BatchCardButton } from "@/src/features/research/ui/batch-card-button";
import type { SourceRowData } from "@/src/features/research/ui/source-row-presentation";
import {
  NoteList,
  type ResearchNoteRow,
} from "@/src/features/research/ui/note-list";
import { Card } from "@/src/ui/card";

// The Sources phase's own pieces, shown in the side panel's Sources tab around
// its source list (research piece 3). Server markup wrapping client islands:
// the add dialog, the batch button and Find papers.

type SourceToolsProps = {
  projectId: string;
  sources: SourceRowData[];
  /** Sources that could have a card and do not — scanned PDFs excluded. */
  missingCardCount: number;
  archived?: boolean;
  scholarIntent?: { token: string; identifier: boolean };
  findOnOpen?: boolean;
};

/**
 * Adding sources: upload, the card batch, and Find papers. The side panel's
 * Sources tab shows these above its own list (research piece 3).
 */
export function SourceTools({
  projectId,
  sources,
  missingCardCount,
  archived = false,
  scholarIntent,
  findOnOpen = false,
}: SourceToolsProps) {
  const atCap = sources.length >= MAX_SOURCES_PER_PROJECT;

  return (
    <div className="space-y-6">
      <div id="source-upload" className="flex scroll-mt-6 flex-wrap items-center gap-3">
        <ProjectSourceUpload
          archived={archived}
          projectId={projectId}
          atCap={atCap}
          sourceCount={sources.length}
          maxSources={MAX_SOURCES_PER_PROJECT}
        />

        {/* Always mounted: a paced batch outlives the last missing card, and
            unmounting at zero would end it before it could say it finished. */}
        <BatchCardButton projectId={projectId} missingCardCount={missingCardCount} />

        {sources.length > 0 && !atCap ? (
          <span className="text-meta font-medium text-muted">
            {`${sources.length} of ${MAX_SOURCES_PER_PROJECT} sources`}
          </span>
        ) : null}
      </div>

      <ScholarSearch key={scholarIntent?.token ?? "default"} projectId={projectId} atCap={atCap}
        archived={archived} intent={scholarIntent} expanded={findOnOpen} />
    </div>
  );
}

/**
 * Project-level notes. §5 asks for free-standing ones — an idea, a gap, a
 * question that belongs to the review rather than to any one paper — and until
 * this list existed they could only be written from inside a source, where
 * they did not belong and were never shown again. Every note in the project
 * appears here, including the ones attached to a source, which is the only
 * view that shows a term's thinking in one place.
 */
export function ProjectNotes({ projectId, notes }: {
  projectId: string;
  /** Every note in the project, source-attached and free-standing alike. */
  notes: ResearchNoteRow[];
}) {
  return (
    <Card tone="quiet">
      <NoteList
        projectId={projectId}
        notes={notes}
        heading="Project notes"
        emptyMessage="Nothing yet. Notes you save from a source appear here too, alongside ideas, gaps and questions that belong to the review rather than to one paper."
      />
    </Card>
  );
}
