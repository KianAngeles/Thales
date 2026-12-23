import "server-only";

import { prisma } from "@/src/lib/db/client";
import { isOwnerEmail } from "@/src/server/auth/access";
import { requireOnboardedAppUser } from "@/src/server/auth/session";

export type Invite = { email: string; joined: boolean };

export async function isOwnerSignedIn(): Promise<boolean> {
  const appUser = await requireOnboardedAppUser();
  return isOwnerEmail(appUser.email);
}

/** Newest first. `joined` means an account has that email. For the owner only. */
export async function listInvites(): Promise<Invite[]> {
  if (!(await isOwnerSignedIn())) {
    throw new Error("Only the owner can see who is invited.");
  }

  const invites = await prisma.invitedEmail.findMany({
    // The email settles the order inside one batch, which shares a time.
    orderBy: [{ createdAt: "desc" }, { email: "asc" }],
    select: { email: true },
  });
  const users = await prisma.user.findMany({
    where: { email: { in: invites.map(({ email }) => email) } },
    select: { email: true },
  });
  const joined = new Set(users.map(({ email }) => email));

  return invites.map(({ email }) => ({ email, joined: joined.has(email) }));
}
