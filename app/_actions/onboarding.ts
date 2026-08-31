"use server";

import { redirect } from "next/navigation";
import { getPostAuthRedirect, resolveAppNextPath } from "@/src/server/auth/redirects";
import { getStartPathForUser } from "@/src/features/settings/server/read";
import { prisma } from "@/src/lib/db/client";
import { requireAppUser } from "@/src/server/auth/session";

export async function completeOnboardingAction(formData: FormData) {
  const appUser = await requireAppUser();
  const next = resolveAppNextPath(String(formData.get("next") ?? ""), "");

  await prisma.user.update({
    where: { id: appUser.id },
    data: {
      onboardingCompleted: true,
      onboardingCompletedAt: new Date(),
    },
  });

  redirect(
    getPostAuthRedirect({
      next,
      onboardingCompleted: true,
      fallback: await getStartPathForUser(appUser.id),
    }),
  );
}
