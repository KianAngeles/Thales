"use server";

import type { AiProvider } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { DraftAssistMode } from "@prisma/client";
import { requireOnboardedAppUser } from "@/src/server/auth/session";
import type { GuidancePoint } from "@/src/features/research/domain/advice-mood";
import { setPartFormat } from "@/src/features/research/server/sections";
import { hasDraftConfirmation, issueDraftConfirmation } from "@/src/features/research/server/draft-confirmation";
import {
  gateMode,
  generateSectionDraft,
  readDraftMode,
} from "@/src/features/research/server/generate-section-draft";

// Drafting a section, and choosing how much help it gets (R5-4).
//
// A Server Action is a public endpoint, so nothing a client posts is trusted.
// Both actions re-check the mode gate (`gateMode`, in the one generation core,
// server/generate-section-draft.ts), against what is stored rather than what
// was sent:
//
// - **The preference**, read through `readPreferences`, which keeps "this
//   student has no preference row" (up_to_draft) and "this row holds a value
//   nothing recognises" (coach_only) apart. Never by querying the column.
// - **The section's sources**: Structure and Draft write from them, so a
//   section with no qualifying source cannot have either.
// - **`domain/assist-mode.ts`** decides. The picker reads the same rule, so the
//   mode offered and the mode accepted cannot disagree.
//
// Draft also requires the student's confirmation for this section (D4).
// The picker holds the signed confirmation in memory for the visit.
//
// Every refusal comes before `runMetered`, so a refused request costs nothing
// and generates nothing. There is no action here — and must never be one — that
// drafts more than the one section a student has open (D4, term 5).

export type DraftFormState = {
  message?: string;
  saved?: boolean;
  draftConfirmation?: string;
  updatedQuote?: { sectionId: string; mode: DraftAssistMode; credits: number };
  /** Coach's answer: shown to the student, never written to the section. */
  coach?: { points: GuidancePoint[]; provider?: AiProvider; wasBackup?: boolean };
};

function readRequest(formData: FormData) {
  return {
    projectId: String(formData.get("projectId") ?? "").trim(),
    sectionId: String(formData.get("sectionId") ?? "").trim(),
    mode: readDraftMode(formData.get("mode")),
  };
}

export type PartFormatFormState = { message?: string; saved?: boolean };

/**
 * Saves a part's format, and with Per beneficiary the groups it covers
 * (piece 2b). Free: no AI call, nothing metered. `setBeneficiaries` says the
 * beneficiary list was sent at all, so an empty list can clear it.
 */
export async function setPartFormatAction(
  _prevState: PartFormatFormState,
  formData: FormData,
): Promise<PartFormatFormState> {
  const appUser = await requireOnboardedAppUser();
  const projectId = String(formData.get("projectId") ?? "").trim();
  const sectionId = String(formData.get("sectionId") ?? "").trim();
  const format = String(formData.get("format") ?? "").trim();
  const beneficiaries = formData.get("setBeneficiaries") === "1"
    ? formData.getAll("beneficiary").map((entry) => String(entry))
    : undefined;

  if (!projectId || !sectionId || !format) {
    return { message: "Choose a format for this part." };
  }

  if (!(await setPartFormat(appUser.id, sectionId, { format, beneficiaries }))) {
    return { message: "That format is not available for this part." };
  }

  revalidatePath(`/research/${projectId}`);

  return { saved: true };
}

/** Confirms Draft for this section without saving a selection or generating. */
export async function confirmSectionDraftModeAction(
  _prevState: DraftFormState,
  formData: FormData,
): Promise<DraftFormState> {
  const appUser = await requireOnboardedAppUser();
  const { projectId, sectionId, mode } = readRequest(formData);

  if (!projectId || !sectionId || mode !== DraftAssistMode.DRAFT) {
    return { message: "Choose Draft for a section to confirm it." };
  }

  const gate = await gateMode(appUser.id, projectId, sectionId, mode);

  if ("refusal" in gate) {
    return { message: gate.refusal };
  }

  return { draftConfirmation: issueDraftConfirmation(appUser.id, projectId, sectionId) };
}

/**
 * Generates for one section in the requested mode, through the one generation
 * core (server/generate-section-draft.ts). The editor's Draft confirmation is
 * the signed token the picker holds for the visit; it is checked here and only
 * its result reaches the core.
 */
export async function generateSectionDraftAction(
  _prevState: DraftFormState,
  formData: FormData,
): Promise<DraftFormState> {
  const startedAt = Date.now();
  const appUser = await requireOnboardedAppUser();
  const { projectId, sectionId, mode } = readRequest(formData);

  if (!projectId || !sectionId || !mode) {
    return { message: "That is not a mode a section can be drafted in." };
  }

  const quotedCredits = formData.get("quotedCredits");

  return generateSectionDraft({ ...appUser, startedAt }, {
    projectId,
    sectionId,
    mode,
    quotedCredits: typeof quotedCredits === "string" ? quotedCredits : null,
    draftConfirmed: mode === DraftAssistMode.DRAFT &&
      hasDraftConfirmation(formData.get("draftConfirmation"), appUser.id, projectId, sectionId),
  });
}
