import "server-only";

import { DocumentOrigin } from "@prisma/client";
import { prisma } from "@/src/lib/db/client";
import { getDueFlashcardCountForCurrentUser } from "@/src/features/flashcards/server/flashcards";
import { countActiveProjects } from "@/src/features/research/server/projects";

/** The small numbers beside Library, Study and Research in the sidebar. */
export type SidebarCounts = {
  /** Documents the student kept, the same set the Library lists. */
  library: number;
  /** Cards in today's review queue, capped the way the queue is. */
  due: number;
  /** Projects that are not archived. */
  research: number;
};

const emptyCounts: SidebarCounts = { library: 0, due: 0, research: 0 };

/**
 * Three counts for the app shell. Null user (signed out) reads nothing.
 *
 * The due count reuses the review queue's own function, which is wrapped in
 * React's `cache`, so a page that also shows it (Home, Study) does not run
 * those queries twice in one render.
 */
export async function getSidebarCounts(
  appUser: { id: string } | null,
): Promise<SidebarCounts> {
  if (!appUser) {
    return emptyCounts;
  }

  const [library, due, research] = await Promise.all([
    prisma.document.count({
      // Same filter as the Library list: a PDF dropped into a chat is not
      // something the student added to their library.
      where: { userId: appUser.id, origin: DocumentOrigin.LIBRARY },
    }),
    getDueFlashcardCountForCurrentUser(),
    countActiveProjects(appUser.id),
  ]);

  return { library, due, research };
}
