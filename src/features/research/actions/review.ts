"use server";

import { revalidatePath } from "next/cache";
import { ResearchArtifactKind, UsageFeature } from "@prisma/client";
import { requireOnboardedAppUser } from "@/src/server/auth/session";
import { AI_UNREACHABLE, aiNotSetUp } from "@/src/lib/ai/provider-errors";
import { getErrorMessage } from "@/src/lib/errors";
import {
  parseQuotedCredits,
  PRICE_CHANGED_MESSAGE,
} from "@/src/features/documents/domain/study-set-size";
import { readPreferences } from "@/src/features/settings/server/read";
import { runMetered } from "@/src/features/usage/server/meter";
import { listArtifacts, saveResearchArtifacts } from "@/src/features/research/server/artifacts";
import { BareCitationError } from "@/src/features/research/server/citation-validation";
import { readOwnedProject } from "@/src/features/research/server/projects";
import { prepareProjectReview, runProjectReview } from "@/src/features/research/server/readiness";
import { listDraftSections } from "@/src/features/research/server/section-draft";
import { listSections } from "@/src/features/research/server/sections";
import { listSources } from "@/src/features/research/server/sources";

type ReviewFormState = {
  message?: string;
  saved?: boolean;
  /** Today's price, sent back when it is above the one the student was shown. */
  quote?: number;
};

export async function generateProjectReviewAction(
  _previous: ReviewFormState,
  formData: FormData,
): Promise<ReviewFormState> {
  const requestedAt = Date.now();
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
  const { estimate } = prepared;
  if (estimate.credits > parseQuotedCredits(formData.get("quotedCredits"))) {
    return { message: PRICE_CHANGED_MESSAGE, quote: estimate.credits };
  }

  const startedAt = new Date();
  try {
    await runMetered({
      userId: user.id,
      timeZone: user.timeZone,
      startedAt: requestedAt,
      feature: UsageFeature.RESEARCH_WRITING,
      estimate,
      storeChargedCredits: true,
      waiveOnFailure: true,
    }, async () => {
      const run = await runProjectReview(prepared.input, preferences.preferredProvider);
      const metadata = {
        provider: run.provider, model: run.model,
        sourceIds: prepared.input.sourcePack.sourceIds,
        degradedGrounding: prepared.degraded,
      };
      // Saved in here, so a review that can't be kept costs nothing.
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
    });
  } catch (error) {
    return { message: error instanceof BareCitationError
      ? "The AI review used a citation outside the project’s source markers. Try again."
      : getErrorMessage(error, "The AI review could not be saved. Try again in a moment.") };
  }
  revalidatePath("/research/" + project.id);
  return { saved: true };
}
