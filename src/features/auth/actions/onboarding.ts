"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  AGREEMENT_BOXES,
  AGREEMENT_VERSION,
  mayNotUseAppYet,
  TICKED,
  type AgreementBox,
} from "@/src/features/legal/domain/agreement";
import { getStartPathForUser } from "@/src/features/settings/server/read";
import { prisma } from "@/src/lib/db/client";
import { getSignedInRedirect } from "@/src/server/auth/redirects";
import { requireAppUser } from "@/src/server/auth/session";

export type AgreementFormState = {
  message?: string;
  /** Sent back so the form can keep them. Never saved. */
  ticked?: AgreementBox[];
};

export async function agreeAction(
  _prevState: AgreementFormState,
  formData: FormData,
): Promise<AgreementFormState> {
  const appUser = await requireAppUser();
  const ticked = AGREEMENT_BOXES.filter((box) => {
    const values = formData.getAll(box);
    return values.length === 1 && values[0] === TICKED;
  });

  if (ticked.length < AGREEMENT_BOXES.length) {
    return { message: "Tick all three boxes to continue.", ticked };
  }

  const now = new Date();

  // One conditional write, so a second press or another tab changes nothing.
  await prisma.user.updateMany({
    where: { id: appUser.id, ...mayNotUseAppYet },
    data: {
      agreedVersion: AGREEMENT_VERSION,
      agreedAt: now,
      onboardingCompleted: true,
      onboardingCompletedAt: appUser.onboardingCompletedAt ?? now,
    },
  });

  // A tab from before may remember pages that only led here.
  revalidatePath("/", "layout");

  redirect(
    getSignedInRedirect(
      String(formData.get("next") ?? ""),
      await getStartPathForUser(appUser.id),
    ),
  );
}
