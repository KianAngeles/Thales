"use server";

import { UsageFeature, type AiProvider } from "@prisma/client";
import { requireOnboardedAppUser } from "@/src/server/auth/session";
import { isAnyChatProviderConfigured } from "@/src/features/study-partner/server/chain";
import { readPreferences } from "@/src/features/settings/server/read";
import {
  parseQuotedCredits,
  PRICE_CHANGED_MESSAGE,
} from "@/src/features/documents/domain/study-set-size";
import { runMetered } from "@/src/features/usage/server/meter";
import type { CritiqueFinding } from "@/src/features/research/domain/critique";
import { readOwnedProject } from "@/src/features/research/server/projects";
import { assembleSectionPack } from "@/src/features/research/server/source-pack";
import { listSources } from "@/src/features/research/server/sources";
import { readDraftSection } from "@/src/features/research/server/section-draft";
import { BareCitationError } from "@/src/features/research/server/citation-validation";
import { runSectionCritique } from "@/src/features/research/server/critique";
import { critiquePrice } from "@/src/features/research/server/prices";
import { critiqueInputFor } from "@/src/features/research/server/run-inputs";
import { getErrorMessage } from "@/src/lib/errors";
import { aiNotSetUp } from "@/src/lib/ai/provider-errors";

// Critique at the public edge (R5-6). It reads and reports; it never writes
// (grounding-and-citations.md §7).
//
// - **Not gated by assist mode.** Critique is available in every mode,
//   coach_only included. It generates nothing into the paper, so it is not
//   what the mode gate in actions/draft.ts governs; this action does not read
//   the preference for permission, only for the preferred provider.
// - **Nothing written.** No writer is imported here — only the owner-scoped
//   read of the section — and the report goes back to the student. With no
//   write, the D12 high-water mark and both provenance columns cannot move.
// - **An empty section is refused before metering.** Critique nothing, report
//   nothing, spend nothing (roadmap.md §8, error states).

export type CritiqueFormState = {
  message?: string;
  findings?: readonly CritiqueFinding[];
  reviewedText?: string;
  provider?: AiProvider;
  model?: string;
  sourceCount?: number;
  excludedSources?: readonly { id: string; title: string; reason: string }[];
  /** Today's price, sent back when it is above the one the student was shown. */
  quote?: number;
};

export async function critiqueSectionAction(
  _prevState: CritiqueFormState,
  formData: FormData,
): Promise<CritiqueFormState> {
  const startedAt = Date.now();
  const appUser = await requireOnboardedAppUser();
  const projectId = String(formData.get("projectId") ?? "").trim();
  const sectionId = String(formData.get("sectionId") ?? "").trim();

  if (!projectId || !sectionId) {
    return { message: "Section reference is missing." };
  }

  if (!isAnyChatProviderConfigured()) {
    return { message: aiNotSetUp("critique").message };
  }

  const section = await readDraftSection(appUser.id, projectId, sectionId);

  if (!section) {
    return { message: "That section could not be found." };
  }

  // The editor names the version it expects. Another tab may have saved
  // since it loaded; refuse before spending rather than critique unseen text.
  const expectedText = formData.get("expectedText");
  if (expectedText !== null && expectedText !== section.studentContent) {
    return {
      message: "This section was saved elsewhere. Reload to see the saved writing before running critique. Nothing was spent.",
    };
  }

  if (section.studentContent.trim().length === 0) {
    return {
      message:
        "Write something in this section first. Critique reads your own text, so there is nothing to critique yet, and nothing was spent.",
    };
  }

  const [project, sectionPack, sources, preferences] = await Promise.all([
    readOwnedProject(appUser.id, projectId),
    assembleSectionPack(appUser.id, projectId, sectionId),
    listSources(appUser.id, projectId),
    readPreferences(appUser.id),
  ]);

  if (!project) {
    return { message: "That project could not be found." };
  }

  const input = {
    ...critiqueInputFor(project, section, sectionPack),
    projectSourceIds: new Set(sources.map((source) => source.id)),
  };
  const estimate = critiquePrice(input);

  if (estimate.credits > parseQuotedCredits(formData.get("quotedCredits"))) {
    return { message: PRICE_CHANGED_MESSAGE, quote: estimate.credits };
  }

  try {
    const metered = await runMetered(
      {
        userId: appUser.id,
        timeZone: appUser.timeZone,
        startedAt,
        feature: UsageFeature.RESEARCH_WRITING,
        estimate,
        storeChargedCredits: true,
        waiveOnFailure: true,
      },
      () => runSectionCritique(input, preferences.preferredProvider),
    );

    return {
      findings: metered.value.findings,
      reviewedText: section.studentContent,
      provider: metered.value.provider,
      model: metered.value.model,
      sourceCount: sectionPack.packed.length,
      excludedSources: sectionPack.excluded,
    };
  } catch (error) {
    if (error instanceof BareCitationError) {
      return {
        message:
          "The critique tried to cite a source by name instead of selecting from this section's sources, so it was discarded. Nothing in your section changed — try again.",
      };
    }

    return {
      message: getErrorMessage(
        error,
        "That critique could not be completed. Nothing in your section changed — try again in a moment.",
      ),
    };
  }
}
