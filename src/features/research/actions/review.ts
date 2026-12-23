"use server";

import { revalidatePath } from "next/cache";
import { ResearchArtifactKind, UsageFeature } from "@prisma/client";
import { requireOnboardedAppUser } from "@/src/server/auth/session";
import { AI_UNREACHABLE, aiNotSetUp } from "@/src/lib/ai/provider-errors";
import { getErrorMessage } from "@/src/lib/errors";
import { readPreferences } from "@/src/features/settings/server/read";
import { runMetered } from "@/src/features/usage/server/meter";
import { listArtifacts, saveResearchArtifacts } from "@/src/features/research/server/artifacts";
import { BareCitationError } from "@/src/features/research/server/citation-validation";
import { readOwnedProject } from "@/src/features/research/server/projects";
import { prepareProjectReview, runProjectReview } from "@/src/features/research/server/readiness";
import { listDraftSections } from "@/src/features/research/server/section-draft";
import { listSections } from "@/src/features/research/server/sections";
import { listSources } from "@/src/features/research/server/sources";

type ReviewFormState = { message?: string; saved?: boolean };

export async function generateProjectReviewAction(
  _previous: ReviewFormState,
  formData: FormData,
): Promise<ReviewFormState> {
  const user = await requireOnboardedAppUser();
  const projectId = String(formData.get("projectId") ?? "").trim();
  if (!projectId) return { message: "Project reference is missing." };
  const project = await readOwnedProject(user.id, projectId);
  if (!project) return { message: "That project could not be found." };
  if (project.archivedAt) return { message: "Restore this project before running the AI review." };

  const [outline, drafts, sources, artifacts, preferences] = await Promise.all([
    listSections(user.id, project.id),
    listDraftSections(user.id, project.id),
    listSources(user.id, project.id),
    listArtifacts(user.id, project.id),
    readPreferences(user.id),
  ]);
  const prepared = prepareProjectReview(project, outline, drafts, sources, artifacts);
  // The page shows the same words on every visit, so only a run is logged.
  if (prepared.blocked === AI_UNREACHABLE) return { message: aiNotSetUp("review").message };
  if (prepared.blocked || !prepared.estimate) {
    return { message: prepared.blocked ?? "The review is unavailable." };
  }
  if (formData.get("revision") !== prepared.revision) {
    return { message: "The saved project changed. Reload Review before running it again." };
  }
  const startedAt = new Date();
  try {
    const { value: run } = await runMetered({
      userId: user.id,
      timeZone: user.timeZone,
      feature: UsageFeature.RESEARCH_WRITING,
      estimate: prepared.estimate,
    }, () => runProjectReview(prepared.input, preferences.preferredProvider));

    const metadata = {
      provider: run.provider, model: run.model,
      sourceIds: prepared.input.sourcePack.sourceIds,
      degradedGrounding: prepared.degraded,
    };
    await saveResearchArtifacts(user.id, project.id, [
      {
        ...metadata,
        kind: ResearchArtifactKind.READINESS_REPORT,
        content: {
          revision: prepared.revision,
          excerptedSections: prepared.input.excerptedSections,
          findings: run.value.findings,
        },
      },
      {
        ...metadata,
        kind: ResearchArtifactKind.DEFENSE_QUESTIONS,
        content: { revision: prepared.revision, questions: run.value.questions },
      },
    ], startedAt);
    revalidatePath("/research/" + project.id);
    return { saved: true };
  } catch (error) {
    return { message: error instanceof BareCitationError
      ? "The AI review used a citation outside the project’s source markers. Try again."
      : getErrorMessage(error, "The AI review could not be saved. Try again in a moment.") };
  }
}
