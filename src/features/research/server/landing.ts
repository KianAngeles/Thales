import "server-only";

import { prisma } from "@/src/lib/db/client";
import { ResearchArtifactKind } from "@prisma/client";
import { buildMatrix, qualifiesForSynthesis } from "@/src/features/research/domain/matrix";
import { readSubQuestions } from "@/src/features/research/domain/project-fields";
import { listSources } from "@/src/features/research/server/sources";
import { readSynthesisStatus } from "@/src/features/research/server/synthesis-status";

export async function readLandingProjects(userId: string, projectIds: string[]) {
  if (!projectIds.length) return [];
  const [sources, sections, projects] = await Promise.all([
    Promise.all(projectIds.map((id) => listSources(userId, id))),
    prisma.researchSection.findMany({
      where: { userId, projectId: { in: projectIds } },
      orderBy: [{ projectId: "asc" }, { order: "asc" }],
      select: { id: true, title: true, projectId: true },
    }),
    prisma.researchProject.findMany({
      where: { userId, id: { in: projectIds } },
      select: {
        id: true,
        subQuestions: true,
        artifacts: {
          where: { userId, kind: ResearchArtifactKind.THEME_MAP },
          select: { content: true, sourceIds: true },
        },
      },
    }),
  ]);
  const sectionsByProject = new Map<string, Array<{ id: string; title: string }>>();
  for (const { id, title, projectId } of sections) {
    const entries = sectionsByProject.get(projectId) ?? [];
    entries.push({ id, title });
    sectionsByProject.set(projectId, entries);
  }

  const projectById = new Map(projects.map((project) => [project.id, project]));
  return projectIds.map((id, index) => {
    const project = projectById.get(id);
    const qualifyingSourceIds = sources[index].filter(qualifiesForSynthesis).map((source) => source.id);
    const { nextStep } = readSynthesisStatus({
      projectId: id,
      rows: buildMatrix(sources[index]),
      subQuestions: readSubQuestions(project?.subQuestions),
      themeArtifact: project?.artifacts[0],
      qualifyingSourceIds,
    });
    return {
      id,
      sourceCount: sources[index].length,
      groundedCount: qualifyingSourceIds.length,
      sections: sectionsByProject.get(id) ?? [],
      nextStep,
    };
  });
}
