import "server-only";

import { prisma } from "@/src/lib/db/client";
import { qualifiesForSynthesis } from "@/src/features/research/domain/matrix";
import { listSources } from "@/src/features/research/server/sources";

export async function readLandingProjects(userId: string, projectIds: string[]) {
  if (!projectIds.length) return [];
  const [sources, sections] = await Promise.all([
    Promise.all(projectIds.map((id) => listSources(userId, id))),
    prisma.researchSection.findMany({
      where: { userId, projectId: { in: projectIds } },
      orderBy: [{ projectId: "asc" }, { order: "asc" }],
      select: { id: true, title: true, projectId: true },
    }),
  ]);
  const sectionsByProject = new Map<string, Array<{ id: string; title: string }>>();
  for (const { id, title, projectId } of sections) {
    const entries = sectionsByProject.get(projectId) ?? [];
    entries.push({ id, title });
    sectionsByProject.set(projectId, entries);
  }

  return projectIds.map((id, index) => ({
    id,
    sourceCount: sources[index].length,
    groundedCount: sources[index].filter(qualifiesForSynthesis).length,
    sections: sectionsByProject.get(id) ?? [],
  }));
}
