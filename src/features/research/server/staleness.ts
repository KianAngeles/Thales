import "server-only";

// Whether a saved artifact still describes the project it was built from.
//
// Computed on read by comparing `ResearchArtifact.sourceIds` against the
// project's current qualifying sources — no job, no stored flag, nothing to
// drift. That is architecture.md §3 property 3: adding a source marks existing
// artifacts stale, it does not re-run synthesis, and there is no scheduler in
// this app to run one.
//
// Pure and takes both lists as arguments, so it is testable without a
// database. It lives in `server/` because that is where the roadmap puts it
// and because nothing client-side has both lists.

export type Staleness = {
  stale: boolean;
  /** Qualifying sources added since the artifact was built. */
  addedSourceIds: string[];
  /** Sources the artifact used that no longer qualify, or are gone. */
  removedSourceIds: string[];
};

/**
 * The comparison, as a set difference in both directions.
 *
 * Order is deliberately not a difference. Reordering the source list changes
 * nothing about what a synthesis read, and marking a result stale because a
 * student dragged a row would train them to ignore the banner — which is the
 * one thing the banner cannot survive.
 */
export function compareSources(
  artifactSourceIds: readonly string[],
  currentSourceIds: readonly string[],
): Staleness {
  const was = new Set(artifactSourceIds);
  const now = new Set(currentSourceIds);

  const addedSourceIds = currentSourceIds.filter((id) => !was.has(id));
  const removedSourceIds = artifactSourceIds.filter((id) => !now.has(id));

  return {
    stale: addedSourceIds.length > 0 || removedSourceIds.length > 0,
    addedSourceIds,
    removedSourceIds,
  };
}

/**
 * What the banner says, or null when there is nothing to say.
 *
 * The counts are the point: "1 source added" is actionable and "your synthesis
 * is out of date" is not, and a student deciding whether to spend another
 * generation needs to know how much actually changed.
 */
export function describeStaleness(staleness: Staleness): string | null {
  if (!staleness.stale) {
    return null;
  }

  const parts: string[] = [];

  if (staleness.addedSourceIds.length > 0) {
    const count = staleness.addedSourceIds.length;
    parts.push(`${count} source${count === 1 ? "" : "s"} added`);
  }

  if (staleness.removedSourceIds.length > 0) {
    const count = staleness.removedSourceIds.length;
    parts.push(`${count} no longer in scope`);
  }

  return `${parts.join(", ")} since this was generated.`;
}
