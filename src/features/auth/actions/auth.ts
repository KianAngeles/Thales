"use server";

import { redirect } from "next/navigation";
import {
  getPostAuthRedirect,
  resolveAppNextPath,
  resolveSignedOutPath,
} from "@/src/server/auth/redirects";
import { getStartPathForUser } from "@/src/features/settings/server/read";
import { seedAppearanceCookieForUser } from "@/src/features/settings/server/seed";
import { syncAppUserFromAuth } from "@/src/server/auth/users";
import { createServerSupabaseClient } from "@/src/lib/supabase/server";
import {
  checkRateLimit,
  rateLimits,
  sweepExpiredRateLimits,
} from "@/src/server/guards/rate-limit";

export type AuthFormState = {
  fieldErrors?: {
    email?: string;
    password?: string;
  };
  message?: string;
};

function normalizeCredentials(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");

  return { email, password };
}

function validateCredentials(
  email: string,
  password: string,
  mode: "login" | "signup",
): AuthFormState | null {
  const fieldErrors: NonNullable<AuthFormState["fieldErrors"]> = {};

  if (!email) {
    fieldErrors.email = "Email is required.";
  } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    fieldErrors.email = "Enter a valid email address.";
  }

  if (!password) {
    fieldErrors.password = "Password is required.";
  } else if (mode === "signup" && password.length < 8) {
    fieldErrors.password = "Password must be at least 8 characters long.";
  }

  return Object.keys(fieldErrors).length > 0 ? { fieldErrors } : null;
}

export async function signInAction(
  _prevState: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  const { email, password } = normalizeCredentials(formData);
  const next = resolveAppNextPath(String(formData.get("next") ?? ""), "");
  const validationError = validateCredentials(email, password, "login");

  if (validationError) {
    return validationError;
  }

  // Keyed on the submitted email, because a sign-in attempt has no user id by
  // definition — that is what it is trying to establish. Checked after the
  // shape validation so a malformed submission does not spend an attempt, and
  // before the provider call so a guesser never reaches it.
  const limit = await checkRateLimit(rateLimits.signIn, email);

  if (!limit.ok) {
    return {
      message:
        "Too many sign-in attempts. Wait a few minutes and try again.",
    };
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password,
  });

  if (error || !data.user) {
    return {
      message: error?.message ?? "Unable to sign in with those credentials.",
    };
  }

  const syncResult = await syncAppUserFromAuth({
    authUserId: data.user.id,
    email: data.user.email ?? email,
    provider: "credentials",
  });

  if (syncResult.status === "link-conflict") {
    await supabase.auth.signOut();
    redirect("/login?notice=google-link-review");
  }

  // A browser that has never seen this user has no appearance cookie, so it
  // would render the OS theme no matter what they chose elsewhere. Signing in
  // is the moment their stored choice becomes knowable again.
  await seedAppearanceCookieForUser(syncResult.user.id);

  redirect(
    getPostAuthRedirect({
      next,
      onboardingCompleted: syncResult.user.onboardingCompleted,
      fallback: await getStartPathForUser(syncResult.user.id),
    }),
  );
}

export async function signUpAction(
  _prevState: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  const { email, password } = normalizeCredentials(formData);
  const next = resolveAppNextPath(String(formData.get("next") ?? ""), "");
  const validationError = validateCredentials(email, password, "signup");

  if (validationError) {
    return validationError;
  }

  const limit = await checkRateLimit(rateLimits.signUp, email);

  if (!limit.ok) {
    return {
      message: "Too many sign-up attempts. Try again later.",
    };
  }

  // Expiry rides on traffic, since the app has no scheduler. Signup is the
  // right place for it: rare enough that the extra delete is never on a hot
  // path, frequent enough that the table cannot grow unbounded.
  void sweepExpiredRateLimits();

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
  });

  if (error || !data.user) {
    return {
      message: error?.message ?? "Unable to create your account right now.",
    };
  }

  const syncResult = await syncAppUserFromAuth({
    authUserId: data.user.id,
    email: data.user.email ?? email,
    provider: "credentials",
  });

  if (syncResult.status === "link-conflict") {
    await supabase.auth.signOut();
    redirect("/login?notice=google-link-review");
  }

  if (data.session) {
    redirect(
      getPostAuthRedirect({
        next,
        onboardingCompleted: syncResult.user.onboardingCompleted,
        fallback: await getStartPathForUser(syncResult.user.id),
      }),
    );
  }

  redirect("/login?notice=check-email");
}

export async function signOutAction(formData?: FormData) {
  const supabase = await createServerSupabaseClient();
  await supabase.auth.signOut();

  // Stay where they were rather than landing on a login form. The shell is
  // browsable signed out, so the page they were reading still renders — just
  // without their data. Callers that cannot stay (onboarding) send nothing and
  // get the dashboard.
  redirect(resolveSignedOutPath(String(formData?.get("pathname") ?? "")));
}
