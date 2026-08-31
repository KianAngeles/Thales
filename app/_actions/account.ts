"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/src/lib/db/client";
import { requireOnboardedAppUser } from "@/src/server/auth/session";
import { normalizeDisplayName } from "@/src/features/settings/domain/display-name";
import { createServerSupabaseClient } from "@/src/lib/supabase/server";

/** Matches the minimum the signup form already enforces. */
const MIN_PASSWORD_LENGTH = 8;

export type AccountFormState = {
  message?: string;
  /**
   * What actually landed in the row. Returned because the value is normalized
   * on the way in, so the field the user is still looking at would otherwise
   * disagree with what was saved.
   */
  displayName?: string | null;
};

/**
 * Save the name the app should call this user.
 *
 * Deliberately not part of `updatePreferenceAction`. That action dispatches a
 * field name against a `UserPreference` whitelist and upserts one row; this
 * column is on `User`, which is a different table, a different write, and a
 * different reason to exist.
 */
export async function updateDisplayNameAction(
  value: string,
): Promise<AccountFormState> {
  const appUser = await requireOnboardedAppUser();
  const displayName = normalizeDisplayName(value);

  if (displayName === appUser.displayName) {
    return { displayName };
  }

  try {
    await prisma.user.update({
      where: { id: appUser.id },
      data: { displayName },
    });
  } catch {
    return { message: "Could not save that name. Try again in a moment." };
  }

  revalidatePath("/settings");

  // The name is printed by the sidebar profile card and the header badge, both
  // of which are mounted in the app-wide layout rather than on any one page.
  revalidatePath("/", "layout");

  return { displayName };
}

export type PasswordFormState = {
  fieldErrors?: {
    currentPassword?: string;
    newPassword?: string;
  };
  message?: string;
  ok?: boolean;
};

/**
 * Change the password on an email-and-password account.
 *
 * Supabase's `updateUser` trusts the session and never asks for the old
 * password, which would make this a one-click account takeover for anyone who
 * walks up to an unlocked laptop — the new password is all you need to lock the
 * owner out of every deck they have. So the current password is verified first,
 * by signing in with it. That call issues a fresh session for the same user,
 * which is harmless; a wrong password fails without touching the session that
 * is already there.
 */
export async function changePasswordAction(
  currentPassword: string,
  newPassword: string,
): Promise<PasswordFormState> {
  const appUser = await requireOnboardedAppUser();
  const fieldErrors: NonNullable<PasswordFormState["fieldErrors"]> = {};

  if (!currentPassword) {
    fieldErrors.currentPassword = "Enter your current password.";
  }

  if (!newPassword) {
    fieldErrors.newPassword = "Enter a new password.";
  } else if (newPassword.length < MIN_PASSWORD_LENGTH) {
    fieldErrors.newPassword = `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`;
  } else if (newPassword === currentPassword) {
    fieldErrors.newPassword = "That is already your password.";
  }

  if (Object.keys(fieldErrors).length > 0) {
    return { fieldErrors };
  }

  const supabase = await createServerSupabaseClient();
  const { error: reauthError } = await supabase.auth.signInWithPassword({
    email: appUser.email,
    password: currentPassword,
  });

  if (reauthError) {
    // Every failure here reports as a wrong password. Supabase does not
    // separate a bad credential from a rate limit in a way worth branching on,
    // and a wrong password is both the overwhelmingly likely cause and the only
    // one the user can do anything about.
    return {
      fieldErrors: { currentPassword: "That password is not right." },
    };
  }

  const { error: updateError } = await supabase.auth.updateUser({
    password: newPassword,
  });

  if (updateError) {
    return {
      message: updateError.message || "Could not change your password.",
    };
  }

  return { ok: true };
}

/**
 * Detach Google from an account that also signs in another way.
 *
 * Refused here rather than left to Supabase when Google is the only identity:
 * the API does reject it, but by then the user has clicked a button that looked
 * available, and the error it returns is not written for them.
 */
export async function unlinkGoogleAction(): Promise<AccountFormState> {
  await requireOnboardedAppUser();

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.auth.getUserIdentities();

  if (error || !data) {
    return { message: "Could not read your connected accounts." };
  }

  const google = data.identities.find(
    (identity) => identity.provider === "google",
  );

  if (!google) {
    return { message: "Google is not connected to this account." };
  }

  if (data.identities.length < 2) {
    return {
      message:
        "Google is the only way into this account. Set a password first, then disconnect it.",
    };
  }

  const { error: unlinkError } = await supabase.auth.unlinkIdentity(google);

  if (unlinkError) {
    // Logged with the status and code because the likeliest cause is a project
    // setting rather than anything the request did wrong, and the toast cannot
    // say which without putting raw auth errors in front of a student.
    console.error("[unlinkGoogle] failed", {
      status: unlinkError.status,
      code: unlinkError.code,
      message: unlinkError.message,
    });

    // Deliberately not "try again in a moment". Both linking and unlinking
    // require Enable Manual Linking on the Supabase project, and when it is off
    // no amount of retrying will help — so the message names the thing an
    // operator can actually check.
    return {
      message:
        "Could not disconnect Google. If this keeps happening, manual account linking may be turned off for this project.",
    };
  }

  revalidatePath("/settings");

  return {};
}
