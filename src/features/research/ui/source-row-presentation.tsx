import { DocumentExtractionStatus, ResearchSourceState, type ResearchSourceAccess } from "@prisma/client";
import { formatAuthorList, readAuthors } from "@/src/features/research/domain/source-fields";
import { Badge } from "@/src/ui/badge";

export type SourceRowData = {
  id: string;
  title: string;
  authors: unknown;
  year: number | null;
  publication: string | null;
  metadataVerified: boolean;
  access: ResearchSourceAccess;
  state: ResearchSourceState;
  exclusionReason: string | null;
  cardGeneratedAt: Date | null;
  cardDegradedGrounding: boolean;
  cardPartialRead: boolean;
  documentId: string | null;
  document: { extractionStatus: DocumentExtractionStatus } | null;
};

const STATE_TONE: Record<
  ResearchSourceState,
  "neutral" | "primary" | "success" | "warning"
> = {
  [ResearchSourceState.TO_READ]: "neutral",
  [ResearchSourceState.READING]: "primary",
  [ResearchSourceState.READ]: "success",
  [ResearchSourceState.EXCLUDED]: "warning",
};

export const SOURCE_STATE_LABEL: Record<ResearchSourceState, string> = {
  [ResearchSourceState.TO_READ]: "To read",
  [ResearchSourceState.READING]: "Reading",
  [ResearchSourceState.READ]: "Read",
  [ResearchSourceState.EXCLUDED]: "Excluded",
};

export function SourceStateBadge({ state }: { state: ResearchSourceState }) {
  return <Badge size="sm" tone={STATE_TONE[state]}>{SOURCE_STATE_LABEL[state]}</Badge>;
}

/**
 * What the row says about the card, in one line.
 *
 * The pending case is separated from the scanned case deliberately: "still
 * being read" and "cannot be read" look identical from the outside and mean
 * completely different things about what to do next.
 */
export function cardStatus(source: SourceRowData): {
  label: string;
  tone: "muted" | "warning" | "success";
} {
  if (source.cardGeneratedAt && source.cardPartialRead) {
    // Ahead of the ordinary ready state: a card that skipped the middle of its
    // paper is ready, and is also the one worth opening first.
    return { label: "Card ready — partial read", tone: "warning" };
  }

  if (source.cardGeneratedAt) {
    return {
      label: source.cardDegradedGrounding
        ? "Card ready — from extracted text"
        : "Card ready — read from the PDF",
      tone: "success",
    };
  }

  if (!source.documentId || !source.document) {
    return { label: "No PDF, so no card", tone: "muted" };
  }

  const status = source.document.extractionStatus;

  if (status === DocumentExtractionStatus.PENDING) {
    return { label: "Still reading the PDF…", tone: "muted" };
  }

  if (
    status === DocumentExtractionStatus.INSUFFICIENT ||
    status === DocumentExtractionStatus.FAILED
  ) {
    return { label: "Scanned PDF — no text to read", tone: "warning" };
  }

  return { label: "No card yet", tone: "muted" };
}

export function sourceByline(source: Pick<SourceRowData, "authors" | "year" | "publication">) {
  return [formatAuthorList(readAuthors(source.authors)), source.year, source.publication]
    .filter(Boolean).join(" · ") || "No citation details yet";
}
