"use server";

import { z } from "zod";
import { REPLY_FLAG_REASONS, MAX_FLAG_NOTE } from "@/src/features/research/domain/reply-flags";
import { flagReply, unflagReply } from "@/src/features/research/server/reply-flags";
import { requireOnboardedAppUser } from "@/src/server/auth/session";
import { checkRateLimit, rateLimits } from "@/src/server/guards/rate-limit";

// Flagging a reply is free and calls no model.

export type ReplyFlagFormState = { message?: string; saved?: boolean };

const flagSchema = z.object({
  messageId: z.string().min(1).max(100),
  reason: z.enum(REPLY_FLAG_REASONS as [string, ...string[]]),
  note: z.string().max(MAX_FLAG_NOTE).optional(),
});
const unflagSchema = z.object({ messageId: z.string().min(1).max(100) });

const TOO_MANY = "Too many flags just now. Try again later.";

function text(formData: FormData, name: string) {
  const raw = formData.get(name);
  return typeof raw === "string" ? raw : undefined;
}

export async function flagReplyAction(_prev: ReplyFlagFormState, formData: FormData): Promise<ReplyFlagFormState> {
  const user = await requireOnboardedAppUser();
  const parsed = flagSchema.safeParse({
    messageId: text(formData, "messageId"),
    reason: text(formData, "reason"),
    note: text(formData, "note") || undefined,
  });
  if (!parsed.success) {
    const noteIssue = parsed.error.issues.some((issue) => issue.path[0] === "note");
    return { message: noteIssue ? `Keep the note under ${MAX_FLAG_NOTE} characters.` : "Choose what is wrong with this reply." };
  }
  const limit = await checkRateLimit(rateLimits.researchFlag, user.id);
  if (!limit.ok) return { message: TOO_MANY };
  const result = await flagReply(user.id, {
    messageId: parsed.data.messageId,
    reason: parsed.data.reason as (typeof REPLY_FLAG_REASONS)[number],
    note: parsed.data.note,
  });
  return result.ok ? { saved: true } : { message: result.message };
}

export async function unflagReplyAction(_prev: ReplyFlagFormState, formData: FormData): Promise<ReplyFlagFormState> {
  const user = await requireOnboardedAppUser();
  const parsed = unflagSchema.safeParse({ messageId: text(formData, "messageId") });
  if (!parsed.success) return { message: "That reply could not be found." };
  const limit = await checkRateLimit(rateLimits.researchFlag, user.id);
  if (!limit.ok) return { message: TOO_MANY };
  await unflagReply(user.id, parsed.data.messageId);
  return { saved: true };
}
