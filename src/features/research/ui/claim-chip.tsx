import type { ReactNode } from "react";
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
  /** Full title for choosing between sources with the same author/year label. */
  title?: string;
  /** First author's family name and the year, for prose that names the chip's paper. */
  family?: string | null;
  year?: number | null;
};

/**
 * The pack a synthesis ran over, in the order it was numbered.
 *
 * `[S3]` is a position in the prompt, not an id, and the artifact records the
 * ids in that same order — so the third entry here is what `[S3]` meant. This
 * is the only place that correspondence is relied on, and it is the reason a
 * marker can still be resolved long after the run.
 */
export type PackSourceIds = string[];

/**
 * A citation that resolved, linked to the source it names. Exported for the
 * section editor, whose `[@id]` citations are the same promise in a different
 * syntax: one chip, so a resolved citation looks the same everywhere.
 */
export function SourceChip({
  projectId,
  source,
}: {
  projectId: string;
  source: ClaimSourceLabel;
}) {
  return (
    <Link
      href={`/research/${projectId}/sources/${source.id}`}
      className="inline-flex items-center rounded-full border border-border-stronger bg-surface-2 px-2 py-0.5 text-label font-semibold text-foreground transition-colors hover:bg-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {source.label}
    </Link>
  );
}

/** `[S3]`, anywhere in a stored string. */
const MARKER_PATTERN = /\[\s*S(\d+)\s*\]/gi;

/** Closes the hole a removed marker leaves, so a student reads no scar. */
function tidy(text: string): string {
  return text.replace(/[ \t]{2,}/g, " ").replace(/\s+([.,;:!?])/g, "$1");
}

/**
 * Whether a string still carries a marker. Exported for the guard test: no
 * `[Sn]` may reach a student, in any field, ever.
 */
export function hasSourceMarker(text: string): boolean {
  return new RegExp(MARKER_PATTERN.source, "i").test(text);
}

/**
 * Free text with its `[Sn]` markers rendered as source chips.
 *
 * Every generated string can carry markers, not just the claim bullets: the
 * validator *keeps* a marker that resolves, precisely so it can be shown as a
 * chip here. A field that skipped this step rendered the raw "[S7]" to the
 * student — a reference with no way to follow it, which is the opposite of
 * what the citation contract promises.
 *
 * A marker that resolves to nothing is dropped rather than shown. The
 * validator has already removed those at write time; this is the second line,
 * for text a student has since edited by hand.
 */
export function ProseWithChips({
  projectId,
  text,
  packSourceIds,
  sources,
}: {
  projectId: string;
  text: string;
  packSourceIds: PackSourceIds;
  sources: Map<string, ClaimSourceLabel>;
}) {
  const nodes: ReactNode[] = [];
  const pattern = new RegExp(MARKER_PATTERN.source, "gi");
  let cursor = 0;
  let pending = "";
  let match: RegExpExecArray | null;

  // Text is accumulated across a dropped marker rather than flushed at every
  // match. The two halves of "sentence [S9] continues" are separate slices,
  // and tidying them apart leaves the double space the marker used to fill —
  // the scar this is supposed to prevent.
  function flush() {
    if (pending) {
      nodes.push(tidy(pending));
      pending = "";
    }
  }

  while ((match = pattern.exec(text)) !== null) {
    pending += text.slice(cursor, match.index);
    cursor = match.index + match[0].length;

    const id = packSourceIds[Number(match[1]) - 1];
    const source = id ? sources.get(id) : undefined;

    if (!source) {
      continue;
    }

    flush();
    nodes.push(
      <SourceChip
        key={`${match.index}-${source.id}`}
        projectId={projectId}
        source={source}
      />,
    );
  }

  pending += text.slice(cursor);
  flush();

  return <>{nodes}</>;
}

export function ClaimChips({
  projectId,
  claim,
  sources,
  omit,
}: {
  projectId: string;
  claim: SynthesisClaim;
  sources: Map<string, ClaimSourceLabel>;
  /** Ids already shown inline, so a source is not chipped twice. */
  omit?: Set<string>;
}) {
  const ids = claim.sourceIds.filter((id) => !omit?.has(id));

  if (ids.length === 0) {
    return null;
  }

  return (
    <span className="ml-2 inline-flex flex-wrap gap-1.5 align-middle">
      {ids.map((id) => {
        const source = sources.get(id);

        return source ? (
          <SourceChip key={id} projectId={projectId} source={source} />
        ) : null;
      })}
    </span>
  );
}

/**
 * The ids a string's own markers resolve to, so they are not repeated after it.
 *
 * Exported because any surface rendering prose beside `ClaimChips` needs the same
 * de-duplication — R4's section briefs do. A second copy of this rule would be
 * how "chipped once here, twice there" gets shipped.
 */
export function inlineIds(text: string, packSourceIds: PackSourceIds): Set<string> {
  const ids = new Set<string>();
  const pattern = new RegExp(MARKER_PATTERN.source, "gi");
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(text)) !== null) {
    const id = packSourceIds[Number(match[1]) - 1];

    if (id) {
      ids.add(id);
    }
  }

  return ids;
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
  packSourceIds,
}: {
  projectId: string;
  claims: SynthesisClaim[];
  sources: Map<string, ClaimSourceLabel>;
  packSourceIds: PackSourceIds;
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
                className="mt-2.5 size-1.5 shrink-0 rounded-full bg-active"
              />
              <p className="text-ui leading-7 text-foreground">
                <ProseWithChips
                  projectId={projectId}
                  text={claim.text}
                  packSourceIds={packSourceIds}
                  sources={sources}
                />
                <ClaimChips
                  projectId={projectId}
                  claim={claim}
                  sources={sources}
                  omit={inlineIds(claim.text, packSourceIds)}
                />
              </p>
            </li>
          ))}
        </ul>
      ) : null}

      {interpretations.length > 0 ? (
        <div className="rounded-panel border border-dashed border-border bg-surface p-3.5">
          <p className="text-label font-medium text-faint">
            Not anchored to a source
          </p>
          <p className="mt-1.5 text-meta leading-5 text-muted">
            The model wrote these without pointing at any of your papers. Treat
            them as prompts for your own thinking, not as findings.
          </p>
          <ul className="mt-2.5 space-y-1.5">
            {interpretations.map((claim) => (
              <li key={claim.text} className="text-ui leading-7 text-muted">
                <ProseWithChips
                  projectId={projectId}
                  text={claim.text}
                  packSourceIds={packSourceIds}
                  sources={sources}
                />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
