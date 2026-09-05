import { MAX_SOURCES_PER_PROJECT } from "@/src/features/research/domain/limits";
import { AddSourceDialog } from "@/src/features/research/ui/add-source-dialog";
import { BatchCardButton } from "@/src/features/research/ui/batch-card-button";
import {
  SourceRow,
  type SourceRowData,
} from "@/src/features/research/ui/source-row";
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
}: {
  projectId: string;
  sources: SourceRowData[];
  /** Sources that could have a card and do not — scanned PDFs excluded. */
  missingCardCount: number;
}) {
  const atCap = sources.length >= MAX_SOURCES_PER_PROJECT;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <AddSourceDialog
          projectId={projectId}
          atCap={atCap}
          sourceCount={sources.length}
          maxSources={MAX_SOURCES_PER_PROJECT}
        />

        {missingCardCount > 0 ? <BatchCardButton projectId={projectId} /> : null}

        {sources.length > 0 && !atCap ? (
          <span className="text-xs font-medium text-muted">
            {`${sources.length} of ${MAX_SOURCES_PER_PROJECT} sources`}
          </span>
        ) : null}
      </div>

      {sources.length === 0 ? (
        <EmptyState
          icon={<SourcesIcon />}
          title="No sources yet"
          description="Add the papers you are working from — upload a PDF, or type in a book, a website or an interview. Searching for papers by title or DOI is coming later. Every source you add is citable; the ones with readable text are the ones a synthesis can reason over."
        />
      ) : (
        <ul className="space-y-3">
          {sources.map((source) => (
            <SourceRow key={source.id} projectId={projectId} source={source} />
          ))}
        </ul>
      )}
    </div>
  );
}
