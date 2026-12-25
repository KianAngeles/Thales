import { findingLocation } from "@/src/features/research/domain/finding-location";
import type { SourceCard, SourceCardFinding } from "@/src/features/research/domain/source-card";

/** What of a source decides which page its findings show. */
export type FindingPageSource = {
  metadataVerified: boolean;
  pages: string | null;
  cardEditedAt: Date | null;
};

/**
 * The page to show beside a finding: the student's own, else the checked one,
 * else none. The AI's `pageRef` is shown only on a card edited by hand before
 * `typedPage` existed, where the student may have written it.
 */
export function findingPage(
  source: FindingPageSource,
  card: Pick<SourceCard, "pageCount" | "printedPages">,
  finding: SourceCardFinding,
): string | null {
  if (typeof finding.typedPage === "string") {
    return finding.typedPage || null;
  }

  if (finding.typedPage === undefined && source.cardEditedAt && finding.pageRef) {
    return finding.pageRef;
  }

  return findingLocation(source, card, finding)?.label ?? null;
}
