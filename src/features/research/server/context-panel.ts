import "server-only";

import { DocumentExtractionStatus, type Prisma } from "@prisma/client";
import { prisma } from "@/src/lib/db/client";
import { findingLocation, type FindingLocation, type FindingReader, type OpenFinding } from "@/src/features/research/domain/finding-location";
import { PAGE_MARKER } from "@/src/features/research/domain/locate-findings";
import { readSourceCard } from "@/src/features/research/domain/source-card";

type ListedSource = { id: string; sourceCard: unknown; metadataVerified: boolean; pages: string | null };

const detailSelect = { abstract: true, cardModel: true, cardProvider: true } as const;
type DetailFields = Prisma.ResearchSourceGetPayload<{ select: typeof detailSelect }>;

/** `[Page N]` lines (src/lib/pdf/extraction.ts) as headings a reader can show and scroll to. */
function pageMarkersAsHeadings(text: string): string {
  return text.split(/\r?\n/).map((line) => {
    const marker = PAGE_MARKER.exec(line);
    return marker ? "## Page " + marker[1] : line;
  }).join("\n");
}

/** Pages `from` and `from + 1` of extracted text, or null when it has no such page. */
function pageExcerpt(text: string, from: number): string | null {
  const pages = new Map<number, string[]>();
  let current: number | null = null;
  for (const line of text.split(/\r?\n/)) {
    const marker = PAGE_MARKER.exec(line);
    if (marker) {
      current = Number(marker[1]);
      pages.set(current, []);
    } else if (current !== null) {
      pages.get(current)!.push(line);
    }
  }
  if (!pages.has(from)) return null;
  return [from, from + 1]
    .filter((page) => pages.has(page))
    .map((page) => "## Page " + page + "\n\n" + pages.get(page)!.join("\n").trim())
    .join("\n\n");
}

function resolveFinding(source: ListedSource, findingId: string | string[] | undefined): FindingLocation | null {
  if (typeof findingId !== "string" || !findingId) return null;
  const card = readSourceCard(source.sourceCard);
  const finding = card?.findings.find(({ id }) => id === findingId);
  return card && finding ? findingLocation(source, card, finding) : null;
}

/**
 * Only an id present in the already owner-scoped project list can open detail.
 * A `finding` that resolves to a location on that source's card also brings
 * the reader to open it in; anything else opens the source as before.
 */
export async function readProjectContextSource<Source extends ListedSource>(
  userId: string,
  projectId: string,
  sources: readonly Source[],
  requestedId: string | string[] | undefined,
  requestedFinding?: string | string[],
): Promise<(Source & DetailFields & { finding?: OpenFinding }) | null> {
  if (typeof requestedId !== "string") return null;
  const source = sources.find(({ id }) => id === requestedId);
  if (!source) return null;
  const where = { id: requestedId, userId, projectId };
  const location = resolveFinding(source, requestedFinding);

  if (!location) {
    // The project list already has the card and metadata. Fetch only the
    // detail fields missing from it, without loading the linked document or
    // its text.
    const detail = await prisma.researchSource.findFirst({
      where,
      select: detailSelect,
    });
    return detail ? { ...source, ...detail } : null;
  }

  const detail = await prisma.researchSource.findFirst({
    where,
    select: {
      ...detailSelect, documentId: true,
      document: { select: { storagePath: true, extractionStatus: true, extractedText: true } },
    },
  });
  if (!detail) return null;

  // As the source page decides: a stored file is the PDF; no file but ready
  // text (Europe PMC) is the text reader.
  const { document, documentId, ...rest } = detail;
  const ready = document?.extractionStatus === DocumentExtractionStatus.READY ? document.extractedText : null;
  const reader: FindingReader = documentId && document?.storagePath
    ? {
        kind: "pdf",
        fileUrl: `/api/uploads/documents/${documentId}/file`,
        fallbackText: ready && location.pdfPage !== null ? pageExcerpt(ready, location.pdfPage) : null,
      }
    : documentId && ready ? { kind: "text", text: pageMarkersAsHeadings(ready) } : null;
  const finding: OpenFinding = { location, reader };

  return { ...source, ...rest, finding };
}
