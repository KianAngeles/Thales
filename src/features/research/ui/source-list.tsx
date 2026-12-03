import { MAX_SOURCES_PER_PROJECT } from "@/src/features/research/domain/limits";
import { ProjectSourceUpload } from "@/src/features/research/ui/add-source-dialog";
import { ScholarSearch } from "@/src/features/research/ui/scholar-search";
import { BatchCardButton } from "@/src/features/research/ui/batch-card-button";
import {
  SourceRow,
  type SourceRowData,
} from "@/src/features/research/ui/source-row";
import {
  NoteList,
  type ResearchNoteRow,
} from "@/src/features/research/ui/note-list";
import { Card } from "@/src/ui/card";
import { EmptyState } from "@/src/ui/empty-state";

// The Sources tab.
//
// A server component wrapping two client islands — the add dialog and the
// batch button. The rows themselves stay server markup: a project at the cap
// is fifty of them, and none of it is interactive.

function SourcesIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className="size-6">
      <path
        d="M5 6.5A1.5 1.5 0 0 1 6.5 5h11A1.5 1.5 0 0 1 19 6.5v11a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 17.5v-11Z"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <path d="M9 5v14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path
        d="M12 9.5h4M12 13h4"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function SourceList({
  projectId,
  sources,
  missingCardCount,
  notes,
  archived = false,
  scholarIntent,
  findOnOpen = false,
}: {
  projectId: string;
  sources: SourceRowData[];
  /** Sources that could have a card and do not — scanned PDFs excluded. */
  missingCardCount: number;
  /** Every note in the project, source-attached and free-standing alike. */
  notes: ResearchNoteRow[];
  archived?: boolean;
  scholarIntent?: { token: string; identifier: boolean };
  findOnOpen?: boolean;
}) {
  const atCap = sources.length >= MAX_SOURCES_PER_PROJECT;
  const orderedIds = sources.map((source) => source.id);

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

      {sources.length === 0 ? (
        <EmptyState
          icon={<SourcesIcon />}
          title="No sources yet"
          description="Add the papers you are working from — upload a PDF, or type in a book, a website or an interview. You can also search for papers by title or DOI. Sources with readable text can support synthesis."
        />
      ) : (
        <ul className="space-y-3">
          {sources.map((source) => (
            <SourceRow
              key={source.id}
              projectId={projectId}
              source={source}
              orderedIds={orderedIds}
            />
          ))}
        </ul>
      )}

      {/* Project-level notes. §5 asks for free-standing ones — an idea, a
          gap, a question that belongs to the review rather than to any one
          paper — and until this list existed they could only be written
          from inside a source, where they did not belong and were never
          shown again. Every note in the project appears here, including
          the ones attached to a source, which is the only view that shows
          a term's thinking in one place. */}
      <Card tone="quiet">
        <NoteList
          projectId={projectId}
          notes={notes}
          heading="Project notes"
          emptyMessage="Nothing yet. Notes you save from a source appear here too, alongside ideas, gaps and questions that belong to the review rather than to one paper."
        />
      </Card>
    </div>
  );
}
