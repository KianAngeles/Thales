"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/app/_lib/prisma";
import { requireAppUser } from "@/app/_lib/auth/session";
import { isSupportedTimeZone } from "@/app/_lib/time-zone";

// Called from the browser because the server has no other way to learn where
// the user is. Runs on every protected page load but only writes when the
// stored zone is actually wrong, so it settles after one request and stays
// quiet until the user travels.
export async function syncTimeZoneAction(timeZone: string) {
  const appUser = await requireAppUser();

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
