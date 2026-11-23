import "server-only";

import { prisma } from "@/src/lib/db/client";
import { normalizeDoi } from "./normalize";

export type UploadMergeOffer = { sourceId: string; title: string; documentId: string };

export function readUploadedDoi(extracted: string | null | undefined) {
  const opening = (extracted ?? "").slice(0, 2400);
  const matches = [...opening.matchAll(/\b(?:doi\s*:\s*|https?:\/\/(?:dx\.)?doi\.org\/)(10\.\d{4,9}\/[^\s<>"\]]+)/gi)];
  const dois = new Set(matches.map((match) => normalizeDoi(match[1].replace(/[.,;]+$/, ""))).filter(Boolean));
  // More than one printed DOI is ambiguous. A PDF can list its references
  // on the first page, so never guess which identifier describes the file.
  return dois.size === 1 ? [...dois][0] ?? null : null;
}

export async function findDiscoveredUploadMatch(
  userId: string, projectId: string, document: { id: string; extractedText?: string | null },
): Promise<UploadMergeOffer | null> {
  const doi = readUploadedDoi(document.extractedText);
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
