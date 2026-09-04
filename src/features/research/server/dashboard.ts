import "server-only";

import { prisma } from "@/src/lib/db/client";
import { getNextStep } from "@/src/features/research/domain/phases";
import type { ResearchDashboardCard } from "@/src/features/research/domain/types";

// The one project the dashboard puts in front of a student, and the line
// telling them what to do with it.
//
// It lives here rather than in `features/dashboard/server/` because the
// query is about research: the phase it reads and the next step it resolves
// belong to this feature, and a copy in the dashboard would be a second
// opinion about what "next" means. The dashboard imports this module
// directly, which is what `features/dashboard/server/snapshot.ts` already
// does with `features/quizzes/server/weak-spots` and
// `features/settings/server/read` (roadmap.md §12, risk 12).

/**
 * The most recently touched unarchived project, or null.
 *
 * Archived projects are excluded rather than ranked lower. `getNextStep`
 * answers "Archived" for one, and a card whose whole purpose is to name the
 * next action would then prompt nothing — a paper someone deliberately
 * shelved should not become the dashboard's headline just because it was the
 * last thing they touched. Covered by the same
 * `[userId, archivedAt, updatedAt]` index the library list uses.
 */
export async function getResearchDashboardCard(
  userId: string,
): Promise<ResearchDashboardCard | null> {
  const project = await prisma.researchProject.findFirst({
    where: { userId, archivedAt: null },
    orderBy: { updatedAt: "desc" },
    select: { id: true, title: true, phase: true, updatedAt: true },
  });

  if (!project) {
    return null;
  }

  return {
    id: project.id,
    title: project.title,
    phase: project.phase,
    // Resolved here rather than in the card: the component would need the
    // archived timestamp to call this correctly, and this query has already
    // ruled that case out.
    nextStep: getNextStep({ phase: project.phase, archivedAt: null }),
    updatedAt: project.updatedAt,
  };
}
