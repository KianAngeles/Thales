// Which sources the priced AI details step may run on. One predicate, shared by
// the server (which enforces it on every quote and fill) and the pages (which
// decide whether to show the button), so the two cannot drift apart.
//
// Eligible: unconfirmed, a document whose text was read, and no authors, year
// or DOI stored. Confirming is the only manual write path, so a source the
// student edited by hand is confirmed and drops out.

export type AiDetailsCandidate = {
  metadataVerified: boolean;
  year: number | null;
  doi: string | null;
  authors: unknown;
  /** The document's extraction state is READY and it has text. */
  hasReadableText: boolean;
};

export function isEligibleForAiDetails(source: AiDetailsCandidate): boolean {
  return (
    !source.metadataVerified &&
    source.year === null &&
    !source.doi?.trim() &&
    (!Array.isArray(source.authors) || source.authors.length === 0) &&
    source.hasReadableText
  );
}
