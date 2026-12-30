"use server";

import { revalidatePath } from "next/cache";
import { requireOnboardedAppUser } from "@/src/server/auth/session";
import { MAX_SOURCES_PER_PROJECT } from "@/src/features/research/domain/limits";
import {
  fillAiDetails,
  noDetailsMessage,
  quoteAiDetails,
} from "@/src/features/research/server/ai-source-details";
import { readOwnedProject } from "@/src/features/research/server/projects";

// The priced AI details step. Uploads never call it: the student sees a price
// (quoteAiDetailsAction) and agrees to it (fillAiDetailsAction) first.

/** `skipped`: papers another run was filling in, so this one did not charge for them. */
export type AiDetailsState = { message?: string; filled?: number; skipped?: number; quote?: number };

const MISSING_REFERENCE = "Project reference is missing.";

/**
 * Narrows what a client posted: strings only, duplicates counted once, and no
 * more ids than a project can hold. Null means refuse; nothing is queried.
 */
function cleanIds(value: unknown): string[] | null {
  if (!Array.isArray(value) || !value.every((id) => typeof id === "string")) return null;
  const ids = [...new Set(value.filter((id: string) => id.length > 0))];
  return ids.length > MAX_SOURCES_PER_PROJECT ? null : ids;
}

/** The caller's project, or the message to show instead. */
async function readUsableProject(userId: string, projectId: string): Promise<string | null> {
  const project = await readOwnedProject(userId, projectId);
  if (!project) return "That project could not be found.";
  if (project.archivedAt) return "Restore this project before filling in details.";
  return null;
}

export async function quoteAiDetailsAction(input: {
  projectId: string;
  sourceIds: string[];
}): Promise<{ credits: number; sourceIds: string[] } | { message: string }> {
  const appUser = await requireOnboardedAppUser();

  const sourceIds = cleanIds(input?.sourceIds);
  if (typeof input?.projectId !== "string" || !input.projectId || !sourceIds) {
    return { message: MISSING_REFERENCE };
  }

  const refused = await readUsableProject(appUser.id, input.projectId);
  if (refused) return { message: refused };

  const quote = await quoteAiDetails(appUser.id, input.projectId, sourceIds);

  if (quote.sourceIds.length === 0) {
    return { message: noDetailsMessage(sourceIds.length) };
  }

  return quote;
}

export async function fillAiDetailsAction(
  _prevState: AiDetailsState,
  formData: FormData,
): Promise<AiDetailsState> {
  const startedAt = Date.now();
  const appUser = await requireOnboardedAppUser();
  const projectId = String(formData.get("projectId") ?? "").trim();
  const sourceIds = cleanIds(formData.getAll("sourceId"));

  if (!projectId || !sourceIds || sourceIds.length === 0) {
    return { message: "Source reference is missing." };
  }

  const refused = await readUsableProject(appUser.id, projectId);
  if (refused) return { message: refused };

  const result = await fillAiDetails({
    userId: appUser.id,
    timeZone: appUser.timeZone,
    startedAt,
    projectId,
    sourceIds,
    quotedCredits: formData.get("quotedCredits"),
  });

  if (result.quote !== undefined) return { message: result.message, quote: result.quote };

  // Revalidated even when a limit stopped it part-way: what was filled is kept.
  if (result.filled > 0) revalidatePath(`/research/${projectId}`);

  return {
    filled: result.filled,
    ...(result.skipped ? { skipped: result.skipped } : {}),
    ...(result.message ? { message: result.message } : {}),
  };
}
