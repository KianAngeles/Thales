"use server";

import { revalidatePath } from "next/cache";
import { DraftAssistMode, ProgressEventType, UsageFeature } from "@prisma/client";
import { prisma } from "@/src/lib/db/client";
import { recordProgressEvent } from "@/src/server/progress";
import { requireOnboardedAppUser } from "@/src/server/auth/session";
import { isAnyChatProviderConfigured } from "@/src/features/study-partner/server/chain";
import { readPreferences } from "@/src/features/settings/server/read";
import { runMetered } from "@/src/features/usage/server/meter";
import type { GuidancePoint } from "@/src/features/research/domain/advice-mood";
import {
  ASSIST_MODE_LABELS,
  modeAvailability,
  unavailableReason,
} from "@/src/features/research/domain/assist-mode";
import { readOwnedProject } from "@/src/features/research/server/projects";
import { assembleSectionPack } from "@/src/features/research/server/source-pack";
import { BareCitationError } from "@/src/features/research/server/citation-validation";
import {
  runSectionCoach,
  runSectionProse,
  type CoachInput,
} from "@/src/features/research/server/drafting";
import {
  draftInputFor,
  generationEstimate,
} from "@/src/features/research/server/draft-assist";
import {
  readDraftSection,
  setSectionAssistMode,
  writeGeneratedProse,
} from "@/src/features/research/server/section-draft";
import { getErrorMessage } from "@/src/lib/errors";

// Drafting a section, and choosing how much help it gets (R5-4).
//
// A Server Action is a public endpoint, so nothing a client posts is trusted.
// Both actions re-check the mode gate here, against what is stored rather than
// what was sent:
//
// - **The preference**, read through `readPreferences`, which keeps "this
//   student has no preference row" (up_to_draft) and "this row holds a value
//   nothing recognises" (coach_only) apart. Never by querying the column.
// - **The section's sources**: Structure and Draft write from them, so a
//   section with no qualifying source cannot have either.
// - **`domain/assist-mode.ts`** decides. The picker reads the same rule, so the
//   mode offered and the mode accepted cannot disagree.
//
// Generation adds one more: a section generates only in the mode it has opted
// into. Choosing Draft is a per-section act (D4), recorded on the row by
// `setSectionAssistModeAction`; a request cannot opt a section in by naming a
// mode.
//
// Every refusal comes before `runMetered`, so a refused request costs nothing
// and generates nothing. There is no action here — and must never be one — that
// drafts more than the one section a student has open (D4, term 5).

export type DraftFormState = {
  message?: string;
  saved?: boolean;
  updatedQuote?: { sectionId: string; mode: DraftAssistMode; credits: number };
  /** Coach's answer: shown to the student, never written to the section. */
  coach?: { points: GuidancePoint[] };
};

function readMode(value: FormDataEntryValue | null): DraftAssistMode | null {
  const mode = String(value ?? "").trim();

  return Object.hasOwn(DraftAssistMode, mode) ? (mode as DraftAssistMode) : null;
}

function readRequest(formData: FormData) {
  return {
    projectId: String(formData.get("projectId") ?? "").trim(),
    sectionId: String(formData.get("sectionId") ?? "").trim(),
    mode: readMode(formData.get("mode")),
  };
}

/**
 * The gate both actions share. Everything it reads, it reads from the server:
 * the section (owner- and project-scoped), the preference, and the section's
 * own pack.
 */
async function gateMode(
  userId: string,
  projectId: string,
  sectionId: string,
  mode: DraftAssistMode,
) {
  const section = await readDraftSection(userId, projectId, sectionId);

  if (!section) {
    return { refusal: "That section could not be found." } as const;
  }

  const [preferences, sectionPack] = await Promise.all([
    readPreferences(userId),
    assembleSectionPack(userId, projectId, sectionId),
  ]);

  const availability = modeAvailability(mode, {
    preference: preferences.researchDraftMode,
    hasAssignedSources: sectionPack.packed.length > 0,
  });

  if (!availability.available) {
    // The picker shows the same sentence before the click (domain/assist-mode).
    return { refusal: unavailableReason(mode, availability.reason) } as const;
  }

  return { section, sectionPack, preferences } as const;
}

/** Chooses how much help one section gets. Free: it records the mode only. */
export async function setSectionAssistModeAction(
  _prevState: DraftFormState,
  formData: FormData,
): Promise<DraftFormState> {
  const appUser = await requireOnboardedAppUser();
  const { projectId, sectionId, mode } = readRequest(formData);

  if (!projectId || !sectionId || !mode) {
    return { message: "That is not a mode a section can be in." };
  }

  const gate = await gateMode(appUser.id, projectId, sectionId, mode);

  if ("refusal" in gate) {
    return { message: gate.refusal };
  }

  if (!(await setSectionAssistMode(appUser.id, projectId, sectionId, mode))) {
    return { message: "That section could not be found." };
  }

  revalidatePath(`/research/${projectId}`);

  return { saved: true };
}

/**
 * Generates for one section in its own mode. Coach is returned; Structure and
 * Draft are written to the AI side of the section through the one writer.
 */
export async function generateSectionDraftAction(
  _prevState: DraftFormState,
  formData: FormData,
): Promise<DraftFormState> {
  const appUser = await requireOnboardedAppUser();
  const { projectId, sectionId, mode } = readRequest(formData);

  if (!projectId || !sectionId || !mode) {
    return { message: "That is not a mode a section can be drafted in." };
  }

  if (!isAnyChatProviderConfigured()) {
    return {
      message:
        "No AI provider is configured yet. Add GEMINI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY before drafting.",
    };
  }

  const project = await readOwnedProject(appUser.id, projectId);

  if (!project) {
    return { message: "That project could not be found." };
  }

  if (!project.researchQuestion) {
    return {
      message:
        "Save a research question first. A section has to be about something, and nothing was generated.",
    };
  }

  const gate = await gateMode(appUser.id, projectId, sectionId, mode);

  if ("refusal" in gate) {
    return { message: gate.refusal };
  }

  const { section, sectionPack, preferences } = gate;

  if (section.assistMode !== mode) {
    return {
      message: `This section is in ${ASSIST_MODE_LABELS[section.assistMode]} mode. Switch it to ${ASSIST_MODE_LABELS[mode]} first — each section opts in on its own.`,
    };
  }

  // Built without the student's text: Structure and Draft write from the
  // sources, never from a rewrite of what the student wrote. The picker's
  // cost line prices the same input with the same function.
  const input = draftInputFor(project, section, sectionPack);

  try {
    const estimate = generationEstimate(input, mode, section.studentContent);
    const submittedQuote = formData.get("quotedCredits");
    const shownCredits = typeof submittedQuote === "string" && /^\d+$/.test(submittedQuote)
      ? Number(submittedQuote)
      : NaN;

    // The posted number can only require another confirmation. The current
    // server estimate always supplies both the reservation and the Draft cap.
    if (!Number.isSafeInteger(shownCredits) || estimate.credits > shownCredits) {
      revalidatePath(`/research/${projectId}`);
      return { updatedQuote: { sectionId, mode, credits: estimate.credits } };
    }

    const meterInput = {
      userId: appUser.id,
      timeZone: appUser.timeZone,
      feature: UsageFeature.RESEARCH_WRITING,
      estimate,
    };

    if (mode === DraftAssistMode.COACH) {
      const coachInput: CoachInput = { ...input, studentText: section.studentContent };
      const metered = await runMetered(
        meterInput,
        () => runSectionCoach(coachInput, preferences.preferredProvider),
      );

      // Returned, never written: Coach output is chat (grounding §7).
      return { coach: { points: metered.value.points } };
    }

    const metered = await runMetered(
      {
        ...meterInput,
        capChargeAtHold: mode === DraftAssistMode.DRAFT,
      },
      () => runSectionProse(input, mode, preferences.preferredProvider),
    );

    if (!(await writeGeneratedProse(appUser.id, projectId, sectionId, metered.value))) {
      return { message: "That section could not be found." };
    }

    // Only persisted prose is a drafted section. Coach and critique write no
    // section text. As with synthesis, bookkeeping cannot fail saved work.
    try {
      await recordProgressEvent(prisma, {
        type: ProgressEventType.RESEARCH_SECTION_DRAFTED,
        userId: appUser.id,
      });
    } catch (error) {
      console.warn(
        `[research.progress] could not record a drafted section: ${getErrorMessage(error, "Unknown error")}`,
      );
    }

    revalidatePath(`/research/${projectId}`);
    revalidatePath("/dashboard");

    return { saved: true };
  } catch (error) {
    if (error instanceof BareCitationError) {
      return {
        message:
          "The AI tried to cite a source by name instead of selecting from this section's sources, so its answer was discarded. Nothing was written to your section — try again.",
      };
    }

    return {
      message: getErrorMessage(
        error,
        "That could not be generated. Nothing was written to your section — try again in a moment.",
      ),
    };
  }
}
