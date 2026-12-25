import { panelHrefKeepingChat } from "@/src/features/research/domain/panel-param";
import type { SourceCard, SourceCardFinding } from "@/src/features/research/domain/source-card";

export type FindingLocation = {
  findingId: string;
  label: string;
  quote: string;
  pdfPage: number | null;
  section: string | null;
};

/**
 * What the Research panel opens a finding in. The file goes through the same
 * owner-checked route the source page's reader uses; text with no file is
 * shown as text; neither is null, and the panel highlights the finding on the
 * card instead.
 */
export type FindingReader =
  | {
      kind: "pdf";
      fileUrl: string;
      /** The finding's page and the next as text, for a PDF that won't render. */
      fallbackText: string | null;
    }
  | { kind: "text"; text: string }
  | null;

/** A chat citation's finding, resolved for the panel. */
export type OpenFinding = { location: FindingLocation; reader: FindingReader };

const RANGE = /^(?:pp?\.\s*)?(\d+)\s*[–-]\s*(\d+)$/i;

/** First printed page of a verified range that spans exactly `pageCount` pages. */
function verifiedFirstPage(pages: string | null, pageCount: number | null): number | null {
  if (!pages || pageCount === null) {
    return null;
  }

  const match = RANGE.exec(pages.trim());

  if (!match) {
    return null;
  }

  const first = Number(match[1]);
  const last = Number(match[2]);

  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || first > last) {
    return null;
  }

  return last - first + 1 === pageCount ? first : null;
}

export function findingLocation(
  source: { metadataVerified: boolean; pages: string | null },
  card: Pick<SourceCard, "pageCount" | "printedPages">,
  finding: SourceCardFinding,
): FindingLocation | null {
  if (!finding.id || (finding.pdfPage === null && finding.section === null)) {
    return null;
  }

  const { id, quote, pdfPage, section } = finding;
  const build = (label: string): FindingLocation => ({ findingId: id, label, quote, pdfPage, section });

  if (pdfPage !== null) {
    const first = source.metadataVerified ? verifiedFirstPage(source.pages, card.pageCount) : null;

    if (first !== null && card.pageCount !== null && pdfPage >= 1 && pdfPage <= card.pageCount) {
      return build(`p. ${first + pdfPage - 1}`);
    }

    const printed = card.printedPages[id];

    if (printed) {
      return build(`p. ${printed}`);
    }

    return build(`PDF p. ${pdfPage}`);
  }

  return build(`§ ${section}`);
}

export function findingHref(
  projectId: string,
  chatSessionId: string | null,
  sourceId: string,
  findingId: string,
): string {
  return panelHrefKeepingChat(
    projectId,
    chatSessionId,
    "sources",
    { source: sourceId, finding: findingId },
    "source-reader",
  );
}
