import "server-only";

import {
  DocumentExtractionStatus,
  ResearchSourceAccess,
} from "@prisma/client";

// The access tier: what a source may actually be used for.
//
// `docs/research/grounding-and-citations.md` §2 rule 4 — **derived, never
// student-set**. This module is the only place a tier is decided, and that is
// a security property rather than a tidiness one: a student who could assert
// FULL_TEXT could talk a paper nobody can read into a grounded synthesis, and
// the synthesis would then report findings from a source that has none. The
// student cannot catch that, because the badge is exactly what they trust.
//
// Nothing here takes a tier as input. There is no `promote`, no override, and
// no options object with a tier in it — the function's whole signature is
// what is stored, and its output is the only tier the app ever writes.

export type AccessTierInput = {
  /** The uploaded PDF behind this source, if it still has one. */
  documentId: string | null;
  /** That document's extraction result. Null when there is no document. */
  extractionStatus: DocumentExtractionStatus | null;
  /** Held on the source, because a discovered source has no Document at all. */
  abstract: string | null;
};

/**
 * The tier this source qualifies for, from what is actually stored.
 *
 * Three inputs and three outcomes:
 *
 * - `FULL_TEXT` needs a document *and* an extraction that produced readable
 *   text. A scanned PDF is `INSUFFICIENT` and never reaches this tier (rule
 *   3), which is the case local library scans hit constantly.
 * - `ABSTRACT_ONLY` needs an abstract. Citable, and usable for screening and
 *   relevance triage — never for a claim about what the paper found.
 * - `METADATA_ONLY` otherwise. A real, legitimate state: the student read the
 *   paper elsewhere and is citing it.
 *
 * `documentId` is checked before `extractionStatus`, not alongside it. The
 * status is a fact about a document; with no document there is nothing to read
 * it from, and a caller passing a leftover `READY` must not be able to talk
 * the tier back up. That is not hypothetical — `documentId` is `SetNull`, so a
 * deleted PDF leaves exactly that pair behind.
 */
export function deriveAccessTier(
  input: AccessTierInput,
): ResearchSourceAccess {
  const hasReadableText =
    input.documentId !== null &&
    input.extractionStatus === DocumentExtractionStatus.READY;

  if (hasReadableText) {
    return ResearchSourceAccess.FULL_TEXT;
  }

  // Trimmed: an abstract column holding whitespace is an empty abstract, and
  // it would otherwise buy a tier that says the source can be screened.
  if ((input.abstract ?? "").trim().length > 0) {
    return ResearchSourceAccess.ABSTRACT_ONLY;
  }

  return ResearchSourceAccess.METADATA_ONLY;
}

/**
 * Whether a source at this tier may be fed to a synthesis prompt.
 *
 * Rule 1 of §2: full text alone. Themes, contradictions, gap analysis, and any
 * claim about what a paper *found* are built from sources that were actually
 * read. Abstract-only sources still appear in the literature matrix and the
 * reference list — they are legitimate to have read and to cite, and not
 * legitimate to summarise findings from.
 *
 * A `switch` over the enum rather than `=== FULL_TEXT`, so adding a tier is a
 * compile error here instead of a silent exclusion from synthesis.
 */
export function mayEnterSynthesis(tier: ResearchSourceAccess): boolean {
  switch (tier) {
    case ResearchSourceAccess.FULL_TEXT:
      return true;
    case ResearchSourceAccess.ABSTRACT_ONLY:
    case ResearchSourceAccess.METADATA_ONLY:
      return false;
  }
}
