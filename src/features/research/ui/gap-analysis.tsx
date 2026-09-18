import type { GapAnalysis } from "@/src/features/research/domain/synthesis";
import {
  ClaimList,
  ProseWithChips,
  type ClaimSourceLabel,
  type PackSourceIds,
} from "@/src/features/research/ui/claim-chip";

// What the collected literature does not cover, and whether that is what the
// student is actually asking about.
//
// The mismatch warning is prominent by design, per §6's user-facing behaviour.
// A student who has written a research question and then collected sources
// pointing at a different gap has a problem worth hearing about now rather
// than at a defence — and it is the one thing in this tab that contradicts
// something they already decided, so it cannot be a footnote.

export function GapAnalysisView({
  projectId,
  gapAnalysis,
  sources,
  hasResearchQuestion,
  packSourceIds,
}: {
  projectId: string;
  gapAnalysis: GapAnalysis;
  sources: Map<string, ClaimSourceLabel>;
  hasResearchQuestion: boolean;
  packSourceIds: PackSourceIds;
}) {
  const mismatched = gapAnalysis.matchesResearchQuestion === false;

  return (
    <section className="space-y-4">
      <h3 className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
        The gap
      </h3>

      {mismatched ? (
        <div className="rounded-2xl border border-warning/40 bg-warning/10 px-4 py-3.5">
          <p className="text-sm font-semibold leading-6 text-warning">
            This gap is not what your research question asks about.
          </p>
          <p className="mt-1 text-sm leading-6 text-muted">
            {gapAnalysis.mismatchExplanation ? (
              <ProseWithChips
                projectId={projectId}
                text={gapAnalysis.mismatchExplanation}
                packSourceIds={packSourceIds}
                sources={sources}
              />
            ) : (
              "The sources you have collected point somewhere other than the question you saved. One of the two needs to move."
            )}
          </p>
        </div>
      ) : null}

      {!hasResearchQuestion ? (
        <p className="rounded-2xl border border-border bg-surface/70 px-4 py-3 text-sm leading-6 text-muted">
          There is no saved research question to check this against, so the
          cross-check was skipped rather than guessed at. Save one on the
          Question tab and regenerate to have it checked.
        </p>
      ) : null}

      <ClaimList
        projectId={projectId}
        claims={gapAnalysis.gaps}
        sources={sources}
        packSourceIds={packSourceIds}
      />

      {gapAnalysis.justification ? (
        <div className="space-y-1.5 rounded-2xl border border-border bg-surface/70 p-[18px]">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
            A drafted justification
          </p>
          <p className="text-sm leading-8 text-foreground">
            <ProseWithChips
              projectId={projectId}
              text={gapAnalysis.justification}
              packSourceIds={packSourceIds}
              sources={sources}
            />
          </p>
          <p className="text-xs leading-5 text-muted">
            A starting point in your own words, not a paragraph to paste. It is
            the only prose this tab writes.
          </p>
        </div>
      ) : null}
    </section>
  );
}
