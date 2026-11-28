import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "@/src/lib/config/env";

// The editor keeps this proof of confirmation in memory. Binding it to the
// owner and section lets generation verify the opt-in without storing a mode.
export function issueDraftConfirmation(userId: string, projectId: string, sectionId: string) {
  return createHmac("sha256", env.rateLimitHmacKey ?? env.databaseUrl)
    .update(JSON.stringify(["research-draft-confirmation-v1", userId, projectId, sectionId]))
    .digest("base64url");
}

export function hasDraftConfirmation(value: FormDataEntryValue | null, userId: string, projectId: string, sectionId: string) {
  if (typeof value !== "string" || !/^[\w-]{43}$/.test(value)) return false;

  return timingSafeEqual(
    Buffer.from(value),
    Buffer.from(issueDraftConfirmation(userId, projectId, sectionId)),
  );
}
