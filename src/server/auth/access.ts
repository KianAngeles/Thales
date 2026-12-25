import "server-only";

import { env, isProduction } from "@/src/lib/config/env";
import { prisma } from "@/src/lib/db/client";
import { createLogger } from "@/src/lib/logger";
import { getAppUserByAuthId } from "@/src/server/auth/users";

// Who may use Thales. Every way in asks here.

const log = createLogger("access");

// Kept on the process, not the module: Next can load a module more than once.
const once = globalThis as typeof globalThis & { ownerEmailMissingLogged?: boolean };

/**
 * Unset or blank means on in production only. `false` is the one way to say
 * off, and it turns on email sign-up.
 * Update the privacy page before turning this on.
 */
export function isInviteOnly(): boolean {
  return env.inviteOnly ? env.inviteOnly !== "false" : isProduction;
}

export function isOwnerEmail(email: string | null | undefined): boolean {
  // The setting arrives trimmed and in lower case.
  return Boolean(env.ownerEmail) && email?.trim().toLowerCase() === env.ownerEmail;
}

/** Whether someone with this email can only get in with an invite. */
export function needsInvite(email: string): boolean {
  return isInviteOnly() && !isOwnerEmail(email);
}

/** Throws when the list can't be read, so a failure never lets anyone in. */
export async function mayUseThales(email: string): Promise<boolean> {
  if (!isInviteOnly()) return true;

  if (!env.ownerEmail && !once.ownerEmailMissingLogged) {
    once.ownerEmailMissingLogged = true;
    log.error("OWNER_EMAIL is not set, so only invited emails can get in.");
  }

  if (isOwnerEmail(email)) return true;

  const invited = await prisma.invitedEmail.findUnique({
    where: { email: email.trim().toLowerCase() },
    select: { email: true },
  });

  return invited !== null;
}

/** The account behind a signed-in person. A refused person has none here. */
export async function getAllowedAppUser(authUser: { id: string; email?: string }) {
  const appUser = await getAppUserByAuthId(authUser.id);
  // The saved email decides, because only a sign-in through Thales writes it.
  // The one in Supabase can be changed without us.
  const email = appUser ? appUser.email : (authUser.email ?? "");
  const refused = !(await mayUseThales(email));

  return { appUser: refused ? null : appUser, refused };
}
