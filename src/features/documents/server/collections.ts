import "server-only";

import { cache } from "react";
import { prisma } from "@/src/lib/db/client";
import { getOptionalOnboardedAppUser } from "@/src/server/auth/session";

const collectionListSelect = {
  id: true,
  name: true,
  updatedAt: true,
  _count: {
    select: {
      documents: true,
    },
  },
  // Drives the study button's label, and the warnings before the quiz is
  // replaced or its collection deleted. Either one takes the quiz's scores
  // with it, so it has to say what is lost.
  quizSet: {
    select: {
      id: true,
      _count: {
        select: {
          questions: true,
          attempts: true,
        },
      },
    },
  },
} as const;

// Alphabetical: a collection list is a stable reference a student picks
// from, not a recency feed like the documents it groups.
export const listCollectionsForCurrentUser = cache(async () => {
  // Signed-out visitors browse this surface read-only, so it returns
  // empty rather than redirecting.
  const appUser = await getOptionalOnboardedAppUser();

  if (!appUser) {
    return [];
  }

  return prisma.collection.findMany({
    where: {
      userId: appUser.id,
    },
    orderBy: {
      name: "asc",
    },
    select: collectionListSelect,
  });
});

export type CollectionSummary = Awaited<
  ReturnType<typeof listCollectionsForCurrentUser>
>[number];

/**
 * A stale or foreign collection id is treated as "no collection" rather
 * than an error — it can't leak another user's data, and failing the whole
 * document write over a mismatched hidden field would be worse UX than
 * just dropping it.
 */
export async function resolveOwnedCollectionId(
  userId: string,
  collectionId: string | null,
) {
  if (!collectionId) {
    return null;
  }

  const owned = await prisma.collection.findFirst({
    where: {
      id: collectionId,
      userId,
    },
    select: {
      id: true,
    },
  });

  return owned ? owned.id : null;
}
