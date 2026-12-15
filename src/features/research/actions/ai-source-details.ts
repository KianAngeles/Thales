"use server";

import { revalidatePath } from "next/cache";
import { requireOnboardedAppUser } from "@/src/server/auth/session";
import { fillAiDetails, quoteAiDetails } from "@/src/features/research/server/ai-source-details";

// The priced AI details step. Uploads never call it: the student sees a price
// (quoteAiDetailsAction) and agrees to it (fillAiDetailsAction) first.

export type AiDetailsState = { message?: string; filled?: number; quote?: number };

export async function quoteAiDetailsAction(input: {
  projectId: string;
  sourceIds: string[];
}): Promise<{ credits: number; sourceIds: string[] } | { message: string }> {
  const appUser = await requireOnboardedAppUser();

  if (!input.projectId || !Array.isArray(input.sourceIds)) {
    return { message: "Project reference is missing." };
  }

  const quote = await quoteAiDetails(appUser.id, input.projectId, input.sourceIds.map(String));

  if (quote.sourceIds.length === 0) {
    return { message: "These papers already have details, or could not be read." };
  }

  return quote;
}

export async function fillAiDetailsAction(
  _prevState: AiDetailsState,
  formData: FormData,
): Promise<AiDetailsState> {
  const appUser = await requireOnboardedAppUser();
  const projectId = String(formData.get("projectId") ?? "").trim();
  const sourceIds = formData.getAll("sourceId").map(String).filter(Boolean);
  const quotedCredits = Number(formData.get("quotedCredits"));

  if (!projectId || sourceIds.length === 0 || !Number.isFinite(quotedCredits)) {
    return { message: "Source reference is missing." };
  }

  const result = await fillAiDetails({
    userId: appUser.id,
    timeZone: appUser.timeZone,
    projectId,
    sourceIds,
    quotedCredits,
  });

  if (result.quote !== undefined) return { quote: result.quote };

  // Revalidated even when a limit stopped it part-way: what was filled is kept.
  if (result.filled > 0) revalidatePath(`/research/${projectId}`);

  return result.message ? { filled: result.filled, message: result.message } : { filled: result.filled };
}
