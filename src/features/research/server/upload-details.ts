import "server-only";

import { readHeaderDoi, readOpeningArxivId } from "@/src/features/research/domain/library-match";
import { lookupIdentifierDetails, writeLookedUpDetails } from "@/src/features/research/server/add-library-source";
import { isUsableEmbeddedTitle } from "@/src/features/research/server/metadata-extraction";
import { prisma } from "@/src/lib/db/client";

export type UploadDetails = "doi" | "arxiv" | "none";

/** Section labels the extractor marks as headings but which name no paper. */
const SECTION_HEADING = /^(?:abstract|introduction|contents|table of contents|keywords?|references)\b/i;

function firstHeading(opening: string): string | null {
  for (const match of opening.matchAll(/^[ \t]*#{1,6}[ \t]+(.+?)[ \t#]*$/gm)) {
    const heading = match[1]!.replace(/[*_]/g, "").trim();
    if (heading && !SECTION_HEADING.test(heading)) return heading;
  }
  return null;
}

/**
 * The title for a source with no identifier to look up: the PDF's own title
 * when it reads like one, else the first heading of the text, else the file
 * name without its extension.
 */
export function pickUploadTitle(input: { embeddedTitle: string | null; opening: string; fileName: string }): string {
  if (isUsableEmbeddedTitle(input.embeddedTitle)) return input.embeddedTitle!.trim();
  return firstHeading(input.opening) ?? (input.fileName.replace(/\.pdf$/i, "").trim() || input.fileName);
}

/**
 * Free details for a freshly uploaded source: a DOI (or failing that an arXiv
 * ID) printed in the opening goes to the free lookup, and without an answer the
 * best available title is used (except for a reused document, which keeps its
 * own). Never meters; nothing written is confirmed.
 */
export async function fillDetailsForUpload(
  userId: string, sourceId: string, options: { embeddedTitle?: string | null; reused?: boolean } = {},
): Promise<UploadDetails> {
  const source = await prisma.researchSource.findFirst({
    where: { id: sourceId, userId },
    select: { title: true, document: { select: { originalFileName: true, extractedText: true } } },
  });
  if (!source) return "none";

  const opening = (source.document?.extractedText ?? "").slice(0, 4000);
  const doi = readHeaderDoi(opening);
  const arxivId = doi ? null : readOpeningArxivId(opening);
  const identifier = doi ?? arxivId;

  if (identifier) {
    const looked = await lookupIdentifierDetails(identifier);
    if (looked) {
      await writeLookedUpDetails(userId, sourceId, looked, doi ?? looked.doi ?? null);
      return doi ? "doi" : "arxiv";
    }
  }

  // A reused Library document may already carry a title the student chose; a
  // guess from the text must not replace it. A successful lookup above may.
  if (options.reused) return "none";

  const title = pickUploadTitle({
    embeddedTitle: options.embeddedTitle ?? null,
    opening,
    fileName: source.document?.originalFileName ?? source.title,
  });
  await prisma.researchSource.updateMany({ where: { id: sourceId, userId }, data: { title, metadataVerified: false } });
  return "none";
}
