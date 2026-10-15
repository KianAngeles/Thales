"use server";

import { revalidatePath } from "next/cache";
import { DraftAssistMode, UsageFeature } from "@prisma/client";
import { requireOnboardedAppUser } from "@/src/server/auth/session";
import { isAnyChatProviderConfigured } from "@/src/features/study-partner/server/chain";
import { readPreferences } from "@/src/features/settings/server/read";
import { estimatePromptGeneration } from "@/src/features/usage/domain/estimates";
import { runMetered } from "@/src/features/usage/server/meter";
import type { GuidancePoint } from "@/src/features/research/domain/advice-mood";
import { modeAvailability } from "@/src/features/research/domain/assist-mode";
import { readOwnedProject } from "@/src/features/research/server/projects";
import { assembleSectionPack } from "@/src/features/research/server/source-pack";
import { BareCitationError } from "@/src/features/research/server/citation-validation";
import {
  coachRequestSize,
  proseRequestSize,
  runSectionCoach,
  runSectionProse,
  type CoachInput,
  type ProseDraftInput,
} from "@/src/features/research/server/drafting";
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
  /** Coach's answer: shown to the student, never written to the section. */
  coach?: { points: GuidancePoint[] };
};

const MODE_LABELS: Record<DraftAssistMode, string> = {
  COACH: "Coach",
  STRUCTURE: "Structure",
  DRAFT: "Draft",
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
    return {
      refusal:
        availability.reason === "preference"
          ? `${MODE_LABELS[mode]} is turned off by your AI writing help setting. You can change it in Settings › Research.`
          : `${MODE_LABELS[mode]} writes from this section's own sources, and none of them can be used yet. Assign a read source to the section first.`,
    } as const;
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
      message: `This section is in ${MODE_LABELS[section.assistMode]} mode. Switch it to ${MODE_LABELS[mode]} first — each section opts in on its own.`,
    };
  }

  // Built without the student's text: Structure and Draft write from the
  // sources, never from a rewrite of what the student wrote.
  const input: ProseDraftInput = {
    section: {
      title: section.title,
      slot: section.slot,
      wordTarget: section.wordTarget,
      brief: section.brief,
    },
    sectionPack,
    researchQuestion: project.researchQuestion,
    field: project.field,
    level: project.level,
    paperType: project.paperType,
  };

  try {
    if (mode === DraftAssistMode.COACH) {
      const coachInput: CoachInput = { ...input, studentText: section.studentContent };
      const metered = await runMetered(
        {
          userId: appUser.id,
          timeZone: appUser.timeZone,
          feature: UsageFeature.RESEARCH_WRITING,
          estimate: estimatePromptGeneration(coachRequestSize(coachInput)),
        },
        () => runSectionCoach(coachInput, preferences.preferredProvider),
      );

      // Returned, never written: Coach output is chat (grounding §7).
      return { coach: { points: metered.value.points } };
    }

    const metered = await runMetered(
      {
        userId: appUser.id,
        timeZone: appUser.timeZone,
        feature: UsageFeature.RESEARCH_WRITING,
        estimate: estimatePromptGeneration(proseRequestSize(input, mode)),
      },
      () => runSectionProse(input, mode, preferences.preferredProvider),
    );

    if (!(await writeGeneratedProse(appUser.id, projectId, sectionId, metered.value))) {
      return { message: "That section could not be found." };
    }

    revalidatePath(`/research/${projectId}`);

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
