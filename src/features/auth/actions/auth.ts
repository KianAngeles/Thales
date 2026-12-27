"use server";

import { redirect } from "next/navigation";
import {
  getPostAuthRedirect,
  resolveAppNextPath,
  resolveSignedOutPath,
} from "@/src/server/auth/redirects";
import { getStartPathForUser } from "@/src/features/settings/server/read";
import { seedAppearanceCookieForUser } from "@/src/features/settings/server/seed";
import { isInviteOnly } from "@/src/server/auth/access";
import { syncAppUserFromAuth } from "@/src/server/auth/users";
import { createServerSupabaseClient } from "@/src/lib/supabase/server";
import { inviteOnlyMessage } from "@/src/features/auth/domain/notices";
import { checkAuthRateLimits } from "@/src/features/auth/server/rate-limits";
import {
  signInSchema,
  signUpSchema,
  toCredentialFieldErrors,
} from "@/src/features/auth/domain/schemas";

export type AuthFormState = {
  fieldErrors?: {
    email?: string;
    password?: string;
  };
  message?: string;
};

function parseCredentials(
  formData: FormData,
  mode: "login" | "signup",
) {
  const schema = mode === "signup" ? signUpSchema : signInSchema;
  const email = formData.get("email");
  const password = formData.get("password");
  const result = schema.safeParse({
    email: typeof email === "string" ? email : "",
    password: typeof password === "string" ? password : "",
  });

  if (result.success) {
    return result;
  }

  return {
    success: false as const,
    error: { fieldErrors: toCredentialFieldErrors(result.error) },
  };
}

export async function signInAction(
  _prevState: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  // Google is the only way in while Thales is invite-only.
  if (isInviteOnly()) {
    return { message: inviteOnlyMessage };
  }

  const credentials = parseCredentials(formData, "login");
  const next = resolveAppNextPath(String(formData.get("next") ?? ""), "");

  if (!credentials.success) {
    return credentials.error;
  }

  const { email, password } = credentials.data;

  // Check both the account digest and, on a trusted deployment, the client
  // network. Validation happens first so oversized input never reaches either
  // persistence or the auth provider.
  const withinLimits = await checkAuthRateLimits({ mode: "login", email });

  if (!withinLimits) {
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
      message: "Unable to sign in with those credentials.",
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
      user: syncResult.user,
      fallback: await getStartPathForUser(syncResult.user.id),
    }),
  );
}

export async function signUpAction(
  _prevState: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  // Email sign-up is off while Thales is invite-only: Google is the only way in.
  // Update the privacy page before turning this on.
  if (isInviteOnly()) {
    return { message: inviteOnlyMessage };
  }

  const credentials = parseCredentials(formData, "signup");
  const next = resolveAppNextPath(String(formData.get("next") ?? ""), "");

  if (!credentials.success) {
    return credentials.error;
  }

  const { email, password } = credentials.data;

  const withinLimits = await checkAuthRateLimits({ mode: "signup", email });

  if (!withinLimits) {
    return {
      message: "Too many sign-up attempts. Try again later.",
    };
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
  });

  if (error || !data.user) {
    return {
      message: "Unable to create your account right now.",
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
        user: syncResult.user,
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
