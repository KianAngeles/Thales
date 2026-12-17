import "server-only";

import { prisma } from "@/src/lib/db/client";
import { readHeaderDoi } from "@/src/features/research/domain/library-match";
import { normalizeDoi } from "./normalize";

export { readUploadedDoi } from "@/src/features/research/domain/uploaded-doi";

export type UploadMergeOffer = { sourceId: string; title: string; documentId: string };

export async function findDiscoveredUploadMatch(
  userId: string, projectId: string, document: { id: string; extractedText?: string | null },
): Promise<UploadMergeOffer | null> {
  const doi = normalizeDoi(readHeaderDoi(document.extractedText));
  if (!doi) return null;
  const source = await prisma.researchSource.findFirst({
    where: {
      userId, projectId, doi, origin: "DISCOVERED",
      OR: [{ documentId: null }, { document: { extractionStatus: { not: "READY" } } }],
    },
    select: { id: true, title: true },
  });
  return source ? { sourceId: source.id, title: source.title, documentId: document.id } : null;
}
