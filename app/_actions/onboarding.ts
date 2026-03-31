"use server";

import { redirect } from "next/navigation";
import { getPostAuthRedirect, resolveProtectedNextPath } from "@/app/_lib/auth/redirects";
import { prisma } from "@/app/_lib/prisma";
import { requireAppUser } from "@/app/_lib/auth/session";

export async function completeOnboardingAction(formData: FormData) {
  const appUser = await requireAppUser();
  const next = resolveProtectedNextPath(String(formData.get("next") ?? ""), "");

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
    }),
  );
}
