"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/src/lib/db/client";
import { createLogger } from "@/src/lib/logger";
import {
  MAX_INVITES,
  MAX_INVITE_TEXT_LENGTH,
  parseInviteEmails,
  readEmail,
  type InviteResult,
} from "@/src/features/settings/domain/invites";
import { isOwnerSignedIn } from "@/src/features/settings/server/invites";
import { isOwnerEmail } from "@/src/server/auth/access";

// The owner's list of invited students. What the browser sends is never
// trusted, and errors are logged without their text: it can hold an email.

const log = createLogger("settings.invites");

const OWNER_ONLY_MESSAGE = "Only the owner can change this list.";

function nothingAdded(message: string, invalid: string[] = []): InviteResult {
  return { added: 0, alreadyInvited: 0, invalid, message };
}

export async function inviteStudentsAction(text: string): Promise<InviteResult> {
  if (!(await isOwnerSignedIn())) return nothingAdded(OWNER_ONLY_MESSAGE);
  if (typeof text !== "string") return nothingAdded("Enter at least one email.");
  if (text.length > MAX_INVITE_TEXT_LENGTH) {
    return nothingAdded("That's too much text at once. Paste fewer emails.");
  }

  const { emails, invalid } = parseInviteEmails(text);
  // The owner is always let in, so never needs an invite.
  const wanted = emails.filter((email) => !isOwnerEmail(email));

  if (wanted.length === 0) return { added: 0, alreadyInvited: 0, invalid };

  let result: InviteResult;

  try {
    result = await prisma.$transaction(async (tx) => {
      // One add at a time, so two at once can't pass the limit. Reads go on.
      await tx.$executeRaw`LOCK TABLE "InvitedEmail" IN SHARE ROW EXCLUSIVE MODE`;
      const rows = await tx.invitedEmail.findMany({ select: { email: true } });
      const known = new Set(rows.map(({ email }) => email));
      const fresh = wanted.filter((email) => !known.has(email));

      if (fresh.length > 0) {
        if (known.size + fresh.length > MAX_INVITES) {
          return nothingAdded(`You can invite up to ${MAX_INVITES} students.`, invalid);
        }
        await tx.invitedEmail.createMany({ data: fresh.map((email) => ({ email })) });
      }

      return { added: fresh.length, alreadyInvited: wanted.length - fresh.length, invalid };
    });
  } catch {
    log.error("could not save the invites");
    return nothingAdded("Could not save the invites. Try again in a moment.", invalid);
  }

  if (result.added > 0) revalidatePath("/settings");
  return result;
}

/** Deletes the invite and nothing else: the student's account and work stay. */
export async function removeInviteAction(email: string): Promise<{ message?: string }> {
  if (!(await isOwnerSignedIn())) return { message: OWNER_ONLY_MESSAGE };

  const invited = typeof email === "string" ? readEmail(email) : null;
  if (!invited) return { message: "That isn't an email." };

  try {
    await prisma.invitedEmail.deleteMany({ where: { email: invited } });
  } catch {
    log.error("could not remove an invite");
    return { message: "Could not remove that invite. Try again in a moment." };
  }

  revalidatePath("/settings");
  return {};
}
