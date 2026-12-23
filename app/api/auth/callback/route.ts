import type { User } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import {
  createGoogleAuthPopupResponse,
  isGooglePopupFlow,
} from "@/src/server/auth/google-popup";
import { isInviteOnly, mayUseThales } from "@/src/server/auth/access";
import { syncAppUserFromAuth } from "@/src/server/auth/users";
import { getPostAuthRedirect, resolveAppNextPath } from "@/src/server/auth/redirects";
import { getStartPathForUser } from "@/src/features/settings/server/read";
import { appearanceCookieForUser } from "@/src/features/settings/server/seed";
import { prisma } from "@/src/lib/db/client";
import { createLogger } from "@/src/lib/logger";
import { createSupabaseAdminClient } from "@/src/lib/supabase/admin";
import { applyResponseCookies, createRouteHandlerSupabaseClient } from "@/src/lib/supabase/route-handler";

// Errors are logged by name and status only: their text can hold an email.
const log = createLogger("auth-callback");

const errorName = (error: unknown) => (error instanceof Error ? error.name : "unknown");

/** Whether the account's email is also the email of its Google sign-in. */
function hasOwnGoogleIdentity(user: User, email: string) {
  return (user.identities ?? []).some(
    ({ provider, identity_data }) =>
      provider === "google" &&
      typeof identity_data?.email === "string" &&
      identity_data.email.trim().toLowerCase() === email,
  );
}

/**
 * Deletes the sign-in record that Supabase just made for someone who isn't
 * invited. Kept whenever an account has that sign-in or that email, or when we
 * can't tell: a removed student's work must still be theirs if they come back.
 */
async function deleteUnusedSignIn(authUserId: string, email: string) {
  try {
    const account = await prisma.user.findFirst({
      where: { OR: [{ authUserId }, { email }] },
      select: { id: true },
    });

    if (account) {
      return;
    }

    const admin = createSupabaseAdminClient();

    if (!admin) {
      log.warn("Refused sign-in kept: no Supabase service role key is set");
      return;
    }

    const { error } = await admin.auth.admin.deleteUser(authUserId);

    // 404 means it is already gone.
    if (error && error.status !== 404) {
      log.error("Could not delete a refused sign-in", {
        error: error.name,
        status: error.status,
      });
    }
  } catch (error) {
    log.error("Could not delete a refused sign-in", { error: errorName(error) });
  }
}

/** Ends the session that Google's answer just started, on this browser only. */
async function endSession(
  supabase: ReturnType<typeof createRouteHandlerSupabaseClient>,
  request: NextRequest,
  response: NextResponse,
) {
  try {
    await supabase.auth.signOut({ scope: "local" });
  } catch (error) {
    log.warn("Could not end a refused session", { error: errorName(error) });
  }

  // Supabase keeps the cookies when its own sign-out fails.
  for (const { name } of [...request.cookies.getAll(), ...response.cookies.getAll()]) {
    if (name.startsWith("sb-")) {
      response.cookies.set(name, "", { path: "/", maxAge: 0 });
    }
  }
}

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  const isPopupFlow = isGooglePopupFlow(
    request.nextUrl.searchParams.get("popup"),
  );
  const safeNext = resolveAppNextPath(
    request.nextUrl.searchParams.get("next"),
    "",
  );
  const response = NextResponse.next({
    request,
  });

  const backToLogin = (notice: string) => {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("notice", notice);

    if (safeNext) {
      loginUrl.searchParams.set("next", safeNext);
    }

    if (isPopupFlow) {
      return createGoogleAuthPopupResponse({
        response,
        redirectTo: `${loginUrl.pathname}${loginUrl.search}`,
      });
    }

    return applyResponseCookies(response, NextResponse.redirect(loginUrl));
  };

  if (!code) {
    return backToLogin("google-failed");
  }

  const supabase = createRouteHandlerSupabaseClient(request, response);
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);

  if (error || !data.user?.email) {
    return backToLogin("google-failed");
  }

  // Before the sync below, because that one writes.
  if (isInviteOnly()) {
    const email = data.user.email.trim().toLowerCase();
    const ownGoogle = hasOwnGoogleIdentity(data.user, email);
    let allowed: boolean;

    try {
      allowed = ownGoogle && (await mayUseThales(email));
    } catch (listError) {
      log.error("Could not check an invite", { error: errorName(listError) });
      await endSession(supabase, request, response);

      return backToLogin("google-failed");
    }

    if (!allowed) {
      await endSession(supabase, request, response);

      if (ownGoogle) {
        await deleteUnusedSignIn(data.user.id, email);
      } else {
        log.warn("Refused a sign-in: no Google sign-in has the account's email");
      }

      return backToLogin("invite-only");
    }
  }

  const syncResult = await syncAppUserFromAuth({
    authUserId: data.user.id,
    email: data.user.email,
    provider: "google",
  });

  if (syncResult.status === "link-conflict") {
    await supabase.auth.signOut();

    return backToLogin("google-link-review");
  }

  // Same reseed the credential sign-in does, set on the response this route
  // builds by hand rather than through the request-scoped store.
  const appearance = await appearanceCookieForUser(syncResult.user.id);
  response.cookies.set(appearance.name, appearance.value, appearance.options);

  const destinationPath = getPostAuthRedirect({
    next: safeNext,
    onboardingCompleted: syncResult.user.onboardingCompleted,
    fallback: await getStartPathForUser(syncResult.user.id),
  });
  const destination = new URL(destinationPath, request.url);

  if (isPopupFlow) {
    return createGoogleAuthPopupResponse({
      response,
      redirectTo: destinationPath,
    });
  }

  return applyResponseCookies(response, NextResponse.redirect(destination));
}
