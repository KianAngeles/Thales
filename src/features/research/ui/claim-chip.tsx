import Link from "next/link";
import type { SynthesisClaim } from "@/src/features/research/domain/synthesis";

// One claim, with the sources behind it.
//
// The chips are the whole promise of this phase made visible: every finding
// links to a source card the student uploaded, so a claim can be checked in
// two clicks rather than taken on trust. §4 is the contract they render —
// a `finding` has at least one resolving source; an `interpretation` has none
// and must never look like a finding.

export type ClaimSourceLabel = {
  id: string;
  /** "Reyes 2019", or the title when there is nothing shorter. */
  label: string;
};

export function ClaimChips({
  projectId,
  claim,
  sources,
}: {
  projectId: string;
  claim: SynthesisClaim;
  sources: Map<string, ClaimSourceLabel>;
}) {
  if (claim.sourceIds.length === 0) {
    return null;
  }

  return (
    <span className="ml-2 inline-flex flex-wrap gap-1.5 align-middle">
      {claim.sourceIds.map((id) => {
        const source = sources.get(id);

        if (!source) {
          return null;
        }

        return (
          <Link
            key={id}
            href={`/research/${projectId}/sources/${id}`}
            className="inline-flex items-center rounded-full border border-primary/25 bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary transition-colors hover:bg-primary/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {source.label}
          </Link>
        );
      })}
    </span>
  );
}

/**
 * A list of claims, findings and interpretations kept visually apart.
 *
 * §4: an interpretation "never renders looking like a finding". They are in a
 * separate block with its own heading rather than inline with a quieter chip,
 * because a student skimming a theme reads the sentences and not the styling —
 * and an unanchored sentence sitting between two anchored ones is read as
 * having been checked.
 */
export function ClaimList({
  projectId,
  claims,
  sources,
}: {
  projectId: string;
  claims: SynthesisClaim[];
  sources: Map<string, ClaimSourceLabel>;
}) {
  const findings = claims.filter((claim) => claim.kind === "finding");
  const interpretations = claims.filter(
    (claim) => claim.kind === "interpretation",
  );

  return (
    <div className="space-y-3">
      {findings.length > 0 ? (
        <ul className="space-y-2">
          {findings.map((claim) => (
            <li key={claim.text} className="flex gap-2.5">
              <span
                aria-hidden
                className="mt-2.5 size-1.5 shrink-0 rounded-full bg-primary/50"
              />
              <p className="text-sm leading-7 text-foreground">
                {claim.text}
                <ClaimChips
                  projectId={projectId}
                  claim={claim}
                  sources={sources}
                />
              </p>
            </li>
          ))}
        </ul>
      ) : null}

      {interpretations.length > 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-surface/40 p-3.5">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
            Not anchored to a source
          </p>
          <p className="mt-1.5 text-xs leading-5 text-muted">
            The model wrote these without pointing at any of your papers. Treat
            them as prompts for your own thinking, not as findings.
          </p>
          <ul className="mt-2.5 space-y-1.5">
            {interpretations.map((claim) => (
              <li key={claim.text} className="text-sm leading-7 text-muted">
                {claim.text}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
