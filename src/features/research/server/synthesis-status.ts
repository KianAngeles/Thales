import "server-only";

import { buildCoverageWarnings } from "@/src/features/research/domain/coverage";
import type { MatrixRow } from "@/src/features/research/domain/matrix";
import type { SubQuestion } from "@/src/features/research/domain/project-fields";
import { readThemeMap } from "@/src/features/research/domain/synthesis";
import type { ResearchArtifactRow } from "@/src/features/research/server/artifacts";
import { compareSources, describeStaleness } from "@/src/features/research/server/staleness";

export function readSynthesisStatus({ projectId, rows, subQuestions, themeArtifact, qualifyingSourceIds }: {
  projectId: string;
  rows: MatrixRow[];
  subQuestions: SubQuestion[];
  themeArtifact?: Pick<ResearchArtifactRow, "content" | "sourceIds">;
  qualifyingSourceIds: string[];
}) {
  const themeMap = themeArtifact ? readThemeMap(themeArtifact.content) : null;
  const warnings = buildCoverageWarnings({ rows, subQuestions, themeMap });
  const staleness = themeArtifact ? compareSources(themeArtifact.sourceIds, qualifyingSourceIds) : null;
  const staleMessage = staleness ? describeStaleness(staleness) : null;
  const warning = warnings.find((entry) => entry.severity === "caution") ?? warnings[0];
  const projectPath = "/research/" + encodeURIComponent(projectId);
  const nextStep = staleMessage
    ? { message: staleMessage, href: projectPath + "?panel=synthesis#synthesis-generate", label: "Review synthesis" }
    : warning
      ? {
          message: warning.title,
          ...(warning.id === "repeated-claims"
            ? { href: projectPath + "?panel=synthesis#synthesis-themes", label: "Review themes" }
            : { href: projectPath + "?panel=sources", label: "Review sources" }),
        }
      : null;
  return { themeMap, warnings, staleness, nextStep };
}
