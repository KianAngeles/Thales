import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { isAuthRequiredPath } from "@/src/server/auth/redirects";
import { applyResponseCookies } from "@/src/lib/supabase/route-handler";
import { supabaseAnonKey, supabaseUrl } from "@/src/lib/config/public-env";

export async function proxy(request: NextRequest) {
  let response = NextResponse.next({
    request,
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
          request,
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
    return applyResponseCookies(response, NextResponse.redirect(loginUrl));
  }

  return response;
}

export const config = {
  matcher: [
    "/((?!api|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
