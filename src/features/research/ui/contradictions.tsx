import type { Contradictions } from "@/src/features/research/domain/synthesis";
import {
  ClaimList,
  ProseWithChips,
  type ClaimSourceLabel,
  type PackSourceIds,
} from "@/src/features/research/ui/claim-chip";

// Where the sources disagree, and a candidate reason for each conflict.
//
// The explanation is the part worth having. "These two disagree" is something
// a student can see; "they used different instruments on different age groups
// a decade apart" is the sentence that turns a contradiction into a paragraph
// of their review — and it is a candidate reason, offered as one, not a
// resolution of the disagreement.

export function ContradictionsView({
  projectId,
  contradictions,
  sources,
  packSourceIds,
}: {
  projectId: string;
  contradictions: Contradictions;
  sources: Map<string, ClaimSourceLabel>;
  packSourceIds: PackSourceIds;
}) {
  if (contradictions.contradictions.length === 0) {
    return (
      <section className="space-y-2">
        <h3 className="text-label font-medium text-faint">
          Agreements and contradictions
        </h3>
        <p className="text-ui leading-7 text-muted">
          Nothing in your sources contradicts anything else in them. With a
          small set that often means the search has not reached the debate yet,
          rather than that there is no debate.
        </p>
      </section>
    );
  }

  return (
    <section className="space-y-4">
      <h3 className="text-label font-medium text-faint">
        Agreements and contradictions
      </h3>

      <ul className="space-y-4">
        {contradictions.contradictions.map((entry) => (
          <li
            key={entry.summary}
            className="space-y-3 rounded-panel border border-border bg-surface p-[18px]"
          >
            <p className="text-wrap-balance text-reading leading-7 text-foreground">
              <ProseWithChips
                projectId={projectId}
                text={entry.summary}
                packSourceIds={packSourceIds}
                sources={sources}
              />
            </p>

            <ClaimList
              projectId={projectId}
              claims={entry.claims}
              sources={sources}
              packSourceIds={packSourceIds}
            />

            {entry.explanation ? (
              <p className="border-t border-border pt-3 text-ui leading-7 text-muted">
                <span className="font-semibold">One possible reason: </span>
                <ProseWithChips
                  projectId={projectId}
                  text={entry.explanation}
                  packSourceIds={packSourceIds}
                  sources={sources}
                />
              </p>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
