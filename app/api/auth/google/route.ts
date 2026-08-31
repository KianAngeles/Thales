import { NextResponse, type NextRequest } from "next/server";
import { getGoogleAuthState } from "@/src/server/auth/google-config";
import {
  createGoogleAuthPopupResponse,
  isGooglePopupFlow,
} from "@/src/server/auth/google-popup";
import { applyResponseCookies, createRouteHandlerSupabaseClient } from "@/src/lib/supabase/route-handler";
import { resolveAppNextPath } from "@/src/server/auth/redirects";

export async function GET(request: NextRequest) {
  const googleAuthState = getGoogleAuthState();
  const isPopupFlow = isGooglePopupFlow(
    request.nextUrl.searchParams.get("popup"),
  );
  const safeNext = resolveAppNextPath(
    request.nextUrl.searchParams.get("next"),
    "",
  );

  if (!googleAuthState.enabled) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("notice", "google-unavailable");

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

  const callbackUrl = new URL("/api/auth/callback", request.url);

  if (safeNext) {
    callbackUrl.searchParams.set("next", safeNext);
  }

  if (isPopupFlow) {
    callbackUrl.searchParams.set("popup", "1");
  }

  const response = NextResponse.next({
    request,
  });
  const supabase = createRouteHandlerSupabaseClient(request, response);
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: callbackUrl.toString(),
      skipBrowserRedirect: true,
      queryParams: {
        prompt: "select_account",
      },
    },
  });

  if (error || !data.url) {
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

  return applyResponseCookies(response, NextResponse.redirect(data.url));
}
