import { NextResponse, type NextRequest } from "next/server";
import {
  createGoogleAuthPopupResponse,
  isGooglePopupFlow,
} from "@/src/server/auth/google-popup";
import { syncAppUserFromAuth } from "@/src/server/auth/users";
import { getPostAuthRedirect, resolveAppNextPath } from "@/src/server/auth/redirects";
import { getStartPathForUser } from "@/src/features/settings/server/read";
import { appearanceCookieForUser } from "@/src/features/settings/server/seed";
import { applyResponseCookies, createRouteHandlerSupabaseClient } from "@/src/lib/supabase/route-handler";

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  const isPopupFlow = isGooglePopupFlow(
    request.nextUrl.searchParams.get("popup"),
  );
  const safeNext = resolveAppNextPath(
    request.nextUrl.searchParams.get("next"),
    "",
  );

  if (!code) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("notice", "google-failed");

    if (safeNext) {
      loginUrl.searchParams.set("next", safeNext);
    }

    if (isPopupFlow) {
      return createGoogleAuthPopupResponse({
        response: NextResponse.next({ request }),
        redirectTo: `${loginUrl.pathname}${loginUrl.search}`,
      });
    }

    return NextResponse.redirect(loginUrl);
  }

  const response = NextResponse.next({
    request,
  });
  const supabase = createRouteHandlerSupabaseClient(request, response);
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);

  if (error || !data.user?.email) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("notice", "google-failed");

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
  }

  const syncResult = await syncAppUserFromAuth({
    authUserId: data.user.id,
    email: data.user.email,
    provider: "google",
  });

  if (syncResult.status === "link-conflict") {
    await supabase.auth.signOut();

    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("notice", "google-link-review");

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
