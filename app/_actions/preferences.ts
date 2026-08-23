"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/app/_lib/prisma";
import { getCurrentUserState } from "@/app/_lib/auth/session";
import { isSupportedTimeZone } from "@/app/_lib/time-zone";

// Called from the browser because the server has no other way to learn where
// the user is. Runs on every protected page load but only writes when the
// stored zone is actually wrong, so it settles after one request and stays
// quiet until the user travels.
export async function syncTimeZoneAction(timeZone: string) {
  // Returns rather than redirects when signed out. This is the one action the
  // user never asks for — it fires from an effect — so a redirect here would
  // yank an anonymous visitor off whatever page they were reading. Every other
  // action is triggered deliberately, which is why redirecting is right there.
  const currentUser = await getCurrentUserState();
  const appUser = currentUser?.appUser;

  if (!appUser) {
    return;
  }

  if (!isSupportedTimeZone(timeZone) || appUser.timeZone === timeZone) {
    return;
  }

  await prisma.user.update({
    where: {
      id: appUser.id,
    },
    data: {
      timeZone,
    },
  });

  // The streak grid buckets by this zone, so the dashboard is stale the
  // moment it changes.
  revalidatePath("/dashboard");
}
