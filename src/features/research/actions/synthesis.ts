"use server";

import { revalidatePath } from "next/cache";
import {
  ProgressEventType,
  ResearchArtifactKind,
  UsageFeature,
  type Prisma,
} from "@prisma/client";
import { requireOnboardedAppUser } from "@/src/server/auth/session";
import { prisma } from "@/src/lib/db/client";
import { recordProgressEvent } from "@/src/server/progress";
import { isAnyChatProviderConfigured } from "@/src/features/study-partner/server/chain";
import { readPreferences } from "@/src/features/settings/server/read";
import {
  parseQuotedCredits,
  PRICE_CHANGED_MESSAGE,
} from "@/src/features/documents/domain/study-set-size";
import { runMetered } from "@/src/features/usage/server/meter";
import { isBackupAi } from "@/src/features/research/domain/written-by";
import { MIN_SYNTHESIS_SOURCES } from "@/src/features/research/domain/limits";
import { readOwnedProject } from "@/src/features/research/server/projects";
import {
  saveSynthesisArtifacts,
  updateArtifactContent,
} from "@/src/features/research/server/artifacts";
import { assembleSourcePack } from "@/src/features/research/server/source-pack";
import { synthesisPrice } from "@/src/features/research/server/prices";
import { synthesisInputFor } from "@/src/features/research/server/run-inputs";
import { runSynthesis } from "@/src/features/research/server/synthesis";
import { getErrorMessage, toMessage } from "@/src/lib/errors";
import { aiNotSetUp } from "@/src/lib/ai/provider-errors";

// Synthesising, and correcting what came back.
//
// The refusal below the threshold is the important half of this file. §5 makes
// it a first-class outcome: fewer than three qualifying sources is refused
// with a message naming how many qualify and why the others do not, and **no
// AI call is made** — a refusal that still spent a request would be a bug the
// error message hides.

export type SynthesisFormState = {
  message?: string;
  /** Sources that could not take part, named rather than silently skipped. */
  excluded?: Array<{ title: string; reason: string }>;
  saved?: boolean;
  /** Today's price, sent back when it is above the one the student was shown. */
  quote?: number;
};

export async function generateSynthesisAction(
  _prevState: SynthesisFormState,
  formData: FormData,
): Promise<SynthesisFormState> {
  const startedAt = Date.now();
  const appUser = await requireOnboardedAppUser();
  const projectId = String(formData.get("projectId") ?? "").trim();

  if (!projectId) {
    return { message: "Project reference is missing." };
  }

  if (!isAnyChatProviderConfigured()) {
    return { message: aiNotSetUp("synthesis").message };
  }

  const project = await readOwnedProject(appUser.id, projectId);

  if (!project) {
    return { message: "That project could not be found." };
  }

  // Assembled before the meter, and deliberately: this is one owner-scoped
  // query and no provider call, so it costs nothing to find out that the run
  // should be refused.
  const pack = await assembleSourcePack(appUser.id, projectId);

  if (pack.packed.length < MIN_SYNTHESIS_SOURCES) {
    return {
      message: `A synthesis needs at least ${MIN_SYNTHESIS_SOURCES} sources that have been read in full and have a card. ${pack.packed.length === 0 ? "None of yours qualify yet" : `${pack.packed.length} of yours ${pack.packed.length === 1 ? "does" : "do"}`}. Below that there is nothing to compare, so nothing was generated.`,
      excluded: pack.excluded,
    };
  }

  const input = synthesisInputFor(project, pack);
  const estimate = synthesisPrice(input);

  if (estimate.credits > parseQuotedCredits(formData.get("quotedCredits"))) {
    return { message: PRICE_CHANGED_MESSAGE, quote: estimate.credits };
  }

  // Cards built from extracted text carry that forward: a synthesis is only as
  // grounded as what it read, and the badge on the result says so.
  const degraded = await prisma.researchSource.count({
    where: {
      id: { in: pack.sourceIds },
      userId: appUser.id,
      cardDegradedGrounding: true,
    },
  });

  try {
    await runMetered(
      {
        userId: appUser.id,
        timeZone: appUser.timeZone,
        startedAt,
        feature: UsageFeature.RESEARCH_SYNTHESIS,
        // Sized from the prompt this run will send, pack included (#101).
        estimate,
        storeChargedCredits: true,
        waiveOnFailure: true,
      },
      // Inside the callback rather than beside it: called next to runMetered
      // the allowance would be checked while the request was already away.
      async () => {
        const preferred = (await readPreferences(appUser.id)).preferredProvider;
        const run = await runSynthesis(
          input,
          preferred,
          degraded > 0,
        );
        const shared = {
          model: run.model,
          provider: run.provider,
          wasBackup: isBackupAi(run.provider, preferred),
          degradedGrounding: run.degradedGrounding,
          sourceIds: pack.sourceIds,
        };

        // One call, three artifacts. Written together so a student never sees
        // themes from one run beside contradictions from another, and in here
        // so a synthesis that can't be kept costs nothing.
        await saveSynthesisArtifacts(appUser.id, projectId, [
          {
            ...shared,
            kind: ResearchArtifactKind.THEME_MAP,
            content: run.themeMap as unknown as Prisma.InputJsonValue,
          },
          {
            ...shared,
            kind: ResearchArtifactKind.CONTRADICTIONS,
            content: run.contradictions as unknown as Prisma.InputJsonValue,
          },
          {
            ...shared,
            kind: ResearchArtifactKind.GAP_ANALYSIS,
            content: run.gapAnalysis as unknown as Prisma.InputJsonValue,
          },
        ]);
      },
    );

    // Bookkeeping, in its own try: the student asked for a synthesis and got
    // one, and a progress row must not be able to fail the thing it records.
    try {
      await recordProgressEvent(prisma, {
        type: ProgressEventType.RESEARCH_SYNTHESIS_SAVED,
        userId: appUser.id,
      });
    } catch (error) {
      console.warn(
        `[research.progress] could not record a synthesis: ${toMessage(error)}`,
      );
    }
  } catch (error) {
    // A usage limit, a fabricated citation, or an unreadable response all
    // arrive here and leave as the form's normal message. Previous artifacts
    // are untouched, because nothing was written.
    return {
      message: getErrorMessage(
        error,
        "The synthesis could not be generated. Your previous result is untouched — try again in a moment.",
      ),
      excluded: pack.excluded,
    };
  }

  revalidatePath(`/research/${projectId}`);
  revalidatePath("/home");

  return { saved: true, excluded: pack.excluded };
}

export type EditArtifactFormState = {
  message?: string;
  saved?: boolean;
};

/**
 * Correcting an artifact by hand.
 *
 * Free: no provider, no meter. Regenerating rewrites all three artifacts and
 * spends a generation; this fixes the sentence that is wrong — the same trade
 * `updateSummaryAction` makes next door, and the reason `editedAt` exists.
 */
export async function updateArtifactAction(
  _prevState: EditArtifactFormState,
  formData: FormData,
): Promise<EditArtifactFormState> {
  const appUser = await requireOnboardedAppUser();
  const artifactId = String(formData.get("artifactId") ?? "").trim();
  const projectId = String(formData.get("projectId") ?? "").trim();

  if (!artifactId || !projectId) {
    return { message: "Artifact reference is missing." };
  }

  let content: unknown;

  try {
    content = JSON.parse(String(formData.get("content") ?? ""));
  } catch {
    return { message: "That edit could not be read. Nothing was changed." };
  }

  if (!content || typeof content !== "object") {
    return { message: "That edit could not be read. Nothing was changed." };
  }

  if (
    !(await updateArtifactContent(
      appUser.id,
      artifactId,
      content as Prisma.InputJsonValue,
    ))
  ) {
    return { message: "That artifact could not be found." };
  }

  revalidatePath(`/research/${projectId}`);

  return { saved: true };
}
