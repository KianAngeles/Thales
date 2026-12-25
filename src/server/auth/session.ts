import "server-only";

import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { mayUseApp } from "@/src/features/legal/domain/agreement";
import { getAllowedAppUser } from "@/src/server/auth/access";
import { buildOnboardingRedirect, requestedPathHeader } from "@/src/server/auth/redirects";
import { createServerSupabaseClient } from "@/src/lib/supabase/server";

const fetchSession: typeof fetch = (input, init) =>
  fetch(input, {
    ...init,
    cache: "no-store",
    // A fresh signal also opts out of Next's per-render fetch memoization,
    // so a retry reaches Supabase instead of replaying the first response.
    signal: AbortSignal.timeout(5_000),
  });

export const getOptionalUser = cache(async () => {
  const supabase = await createServerSupabaseClient(fetchSession);
  const firstAttempt = await supabase.auth.getUser();
  if (!isAuthRetryableFetchError(firstAttempt.error)) {
    return firstAttempt.data.user;
  }

  const retry = await supabase.auth.getUser();
  if (isAuthRetryableFetchError(retry.error)) {
    throw new Error("Unable to verify your sign-in. Try again in a moment.", {
      cause: retry.error,
    });
  }

  return retry.data.user;
});

/** `refused` means signed in, but not invited. `appUser` is then null. */
export const getCurrentUserState = cache(async () => {
  const authUser = await getOptionalUser();

  if (!authUser) {
    return null;
  }

  const { appUser, refused } = await getAllowedAppUser(authUser);

  return {
    authUser,
    appUser,
    refused,
  };
});

export const requireUser = cache(async () => {
  const currentUser = await getCurrentUserState();

  if (!currentUser?.authUser) {
    redirect("/login");
  }

  if (currentUser.refused) {
    redirect("/login?notice=invite-only");
  }

  return currentUser.authUser;
});

/** Sends a student who must still agree to the step, and back here afterwards. */
async function redirectToOnboarding(): Promise<never> {
  redirect(buildOnboardingRedirect((await headers()).get(requestedPathHeader)));
}

/**
 * Doesn't ask whether they agreed to the terms. Only for agreeing and for
 * deleting the account; everything else uses `requireOnboardedAppUser`.
 */
export const requireAppUser = cache(async () => {
  const currentUser = await getCurrentUserState();

  if (!currentUser?.authUser) {
    redirect("/login");
  }

  if (currentUser.refused) {
    redirect("/login?notice=invite-only");
  }

  if (!currentUser.appUser) {
    redirect("/login?notice=google-link-review");
  }

  return currentUser.appUser;
});

export const requireOnboardedAppUser = cache(async () => {
  const appUser = await requireAppUser();

  if (!mayUseApp(appUser)) {
    await redirectToOnboarding();
  }

  return appUser;
});

/**
 * The signed-in user, or null when nobody is signed in — for readers that back
 * pages an anonymous visitor is allowed to browse, which return empty data
 * rather than redirecting.
 *
 * A signed-in student who isn't invited is told so instead, and one who hasn't
 * agreed to the terms is sent to that step. Following a link doesn't run the
 * shell's check again, and empty pages would look as if their work was deleted.
 * So nothing the sign-in page or that step needs may call this.
 *
 * Do not short-circuit before `getCurrentUserState()`. It reads cookies, and
 * that read is the only thing keeping these pages dynamic. Returning early
 * without it would let the anonymous render be prerendered at build time and
 * then served to signed-in users.
 */
export const getOptionalOnboardedAppUser = cache(async () => {
  const currentUser = await getCurrentUserState();

  if (currentUser?.refused) {
    redirect("/login?notice=invite-only");
  }

  if (!currentUser?.appUser) {
    return null;
  }

  if (!mayUseApp(currentUser.appUser)) {
    await redirectToOnboarding();
  }

  return currentUser.appUser;
});

export type AppShellViewer =
  | { status: "anonymous" }
  | { status: "signedIn"; appUser: NonNullable<
      Awaited<ReturnType<typeof getCurrentUserState>>
    >["appUser"] };

/**
 * Who the app shell is rendering for.
 *
 * Only a genuinely anonymous visitor gets the browsable shell. The three
 * in-between states redirect instead, because showing someone a "sign in to
 * continue" prompt while they are already signed in is worse than a redirect —
 * and one of them is every student who hasn't agreed to the current terms.
 * The third is a student who isn't invited.
 */
export const resolveAppShellViewer = cache(async (): Promise<AppShellViewer> => {
  const currentUser = await getCurrentUserState();

  if (!currentUser?.authUser) {
    return { status: "anonymous" };
  }

  if (currentUser.refused) {
    redirect("/login?notice=invite-only");
  }

  if (!currentUser.appUser) {
    redirect("/login?notice=google-link-review");
  }

  if (!mayUseApp(currentUser.appUser)) {
    await redirectToOnboarding();
  }

  return { status: "signedIn", appUser: currentUser.appUser };
});
