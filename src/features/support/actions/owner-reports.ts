"use server";

import { revalidatePath } from "next/cache";
import { isOwnerSignedIn } from "@/src/features/settings/server/invites";
import { deleteReport } from "@/src/features/support/server/reports";
import { createLogger } from "@/src/lib/logger";

// The owner's list of problem reports. What the browser sends is never trusted,
// and errors are logged without their text: it can hold a student's words.

const log = createLogger("support.owner-reports");

export async function deleteReportAction(id: string): Promise<{ message?: string }> {
  if (!(await isOwnerSignedIn())) return { message: "Only the owner can delete a report." };
  if (typeof id !== "string" || !/^\w{1,100}$/.test(id)) return { message: "That isn't a report." };

  try {
    await deleteReport(id);
  } catch {
    log.error("could not delete a report");
    return { message: "Could not delete that report. Try again in a moment." };
  }

  revalidatePath("/settings");
  return {};
}
