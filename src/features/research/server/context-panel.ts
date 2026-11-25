import "server-only";

import { prisma } from "@/src/lib/db/client";

/** Only an id present in the already owner-scoped project list can open detail. */
export async function readProjectContextSource<Source extends { id: string }>(
  userId: string,
  projectId: string,
  sources: readonly Source[],
  requestedId: string | string[] | undefined,
) {
  if (typeof requestedId !== "string") return null;
  const source = sources.find(({ id }) => id === requestedId);
  if (!source) return null;

  // The project list already has the card and metadata. Fetch only the detail
  // fields missing from it, without loading the linked document or its text.
  const detail = await prisma.researchSource.findFirst({
    where: { id: requestedId, userId, projectId },
    select: { abstract: true, cardModel: true, cardProvider: true },
  });
  return detail ? { ...source, ...detail } : null;
}
