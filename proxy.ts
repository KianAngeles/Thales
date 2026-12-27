import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { isAuthRequiredPath, requestedPathHeader } from "@/src/server/auth/redirects";
import { applyResponseCookies } from "@/src/lib/supabase/route-handler";
import { supabaseAnonKey, supabaseUrl } from "@/src/lib/config/public-env";
import {
  buildContentSecurityPolicy,
  getCspHeaderName,
  getCspMode,
} from "@/src/server/security/csp";

export async function proxy(request: NextRequest) {
  const nonce = crypto.randomUUID().replaceAll("-", "");
  const csp = buildContentSecurityPolicy({
    nonce,
    supabaseOrigin: new URL(supabaseUrl).origin,
    development: process.env.NODE_ENV === "development",
  });
  const cspHeaderName = getCspHeaderName(getCspMode());
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  requestHeaders.set(requestedPathHeader, request.nextUrl.pathname + request.nextUrl.search);

  let response = NextResponse.next({
    request: { headers: requestHeaders },
  });

  const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => {
          request.cookies.set(name, value);
        });

        response = NextResponse.next({
          request: { headers: requestHeaders },
        });

        cookiesToSet.forEach(({ name, value, options }) => {
          response.cookies.set(name, value, options);
        });
      },
    },
  });

  const {
    data: { session },
  } = await supabase.auth.getSession();

  const { pathname } = request.nextUrl;
  const isOnboardingRoute = pathname === "/onboarding";
  const isAuthenticated = Boolean(session);

  // Most of the app is browsable read-only while signed out; only the paths
  // that genuinely cannot render without an account are bounced here.
  if (!isAuthenticated && (isAuthRequiredPath(pathname) || isOnboardingRoute)) {
    const loginUrl = new URL("/login", request.url);

    if (isAuthRequiredPath(pathname)) {
      loginUrl.searchParams.set("next", pathname);
    }

    // A fresh response would drop any refreshed auth cookies `setAll` just
    // wrote onto `response`, silently losing a token that was rotated during
    // this very request.
    const redirect = applyResponseCookies(response, NextResponse.redirect(loginUrl));
    redirect.headers.set(cspHeaderName, csp);
    return redirect;
  }

  response.headers.set(cspHeaderName, csp);
  return response;
}

export const config = {
  matcher: [
    "/((?!api|_next/static|_next/image|favicon.ico|film/[^/]+\\.mp4$|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
