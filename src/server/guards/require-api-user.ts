import "server-only";

import { NextResponse, type NextRequest } from "next/server";
import type { User } from "@supabase/supabase-js";
import { mayUseApp } from "@/src/features/legal/domain/agreement";
import { buildOnboardingRedirect } from "@/src/server/auth/redirects";
import { getAllowedAppUser } from "@/src/server/auth/access";
import { agreeFirstMessage, inviteOnlyMessage } from "@/src/features/auth/domain/notices";
import {
  applyResponseCookies,
  createRouteHandlerSupabaseClient,
} from "@/src/lib/supabase/route-handler";

// One implementation of the check every API route has to make.
//
// Six route handlers each carried their own copy of this: read the Supabase
// user, look up the Prisma record, refuse if they haven't agreed to the terms. The
// copies had drifted into two dialects — redirect for routes a browser
// navigates to, 401/403 JSON for routes the app fetches — but the sequence
// underneath was the same twenty-five lines each time.
//
// Duplicating an authorization check is worse than duplicating anything else,
// because the failure is silent: a new route is secure only if whoever wrote it
// remembered to paste the preamble, and nothing complains when they do not.
//
// `proxy.ts` cannot cover this. Its matcher deliberately excludes `/api`, and
// the onboarding check needs Prisma, which the proxy has no business reaching.

type AppUser = NonNullable<Awaited<ReturnType<typeof getAllowedAppUser>>["appUser"]>;

export type ApiUserSuccess = {
  ok: true;
  authUser: User;
  appUser: AppUser;
  /**
   * The client this check already built. Handed back so a route that needs
   * Supabase for its actual work — signing a storage URL, reading identities —
   * reuses one client per request instead of constructing a second.
   */
  supabase: ReturnType<typeof createRouteHandlerSupabaseClient>;
  /** Copies refreshed auth cookies onto JSON, redirects, or native streams. */
  finalizeResponse: <T extends Response>(response: T) => T;
};

export type ApiUserFailure = {
  ok: false;
  /** Ready to return as-is. */
  response: NextResponse;
};

export type ApiUserResult = ApiUserSuccess | ApiUserFailure;

/**
 * How a route answers a request it will not serve.
 *
 * `redirect` for routes a person navigates to — the signed PDF route, the
 * export download — where landing on the login page is the useful outcome.
 * `json` for routes the app fetches, where a redirect would arrive at the
 * caller as an opaque HTML body instead of an error it can act on.
 */
export type UnauthenticatedMode = "redirect" | "json";

/**
 * Authenticate and authorize an API request.
 *
 * Returns either the user plus a finalizer carrying any refreshed cookies, or a
 * finished rejection to hand straight back. Callers must pass every success
 * response through `result.finalizeResponse(…)`; a fresh response returned
 * directly drops a token that Supabase rotated during this very request.
 */
export async function requireApiUser(
  request: NextRequest,
  options: {
    mode: UnauthenticatedMode;
    /** Where to send an unauthenticated browser, and what to resume after onboarding. */
    next?: string;
    /** Only for the download and a student's own PDFs, which open without agreeing. */
    beforeAgreeing?: boolean;
  },
): Promise<ApiUserResult> {
  const response = NextResponse.next({ request });
  const supabase = createRouteHandlerSupabaseClient(request, response);
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const next = options.next ?? "/home";

  const reject = (
    status: 401 | 403,
    message: string,
    redirectTo: () => URL,
  ): ApiUserFailure => {
    if (options.mode === "json") {
      return {
        ok: false,
        response: applyResponseCookies(
          response,
          NextResponse.json({ message }, { status }),
        ),
      };
    }

    return {
      ok: false,
      response: applyResponseCookies(
        response,
        NextResponse.redirect(redirectTo()),
      ),
    };
  };

  if (!user) {
    return reject(401, "Not authenticated.", () => {
      const loginUrl = new URL("/login", request.url);
      loginUrl.searchParams.set("next", next);
      return loginUrl;
    });
  }

  const { appUser, refused } = await getAllowedAppUser(user);

  if (refused) {
    return reject(403, inviteOnlyMessage, () => {
      const loginUrl = new URL("/login", request.url);
      loginUrl.searchParams.set("notice", "invite-only");
      return loginUrl;
    });
  }

  // No Prisma row behind a valid session means the Google linking review path,
  // not a plain 401 — the account exists, it just has not been connected.
  if (!appUser) {
    return reject(403, "Account is not available.", () => {
      const loginUrl = new URL("/login", request.url);
      loginUrl.searchParams.set("notice", "google-link-review");
      return loginUrl;
    });
  }

  if (!options.beforeAgreeing && !mayUseApp(appUser)) {
    return reject(403, agreeFirstMessage, () =>
      new URL(buildOnboardingRedirect(next), request.url),
    );
  }

  return {
    ok: true,
    authUser: user,
    appUser,
    supabase,
    finalizeResponse: <T extends Response>(target: T) =>
      applyResponseCookies(response, target),
  };
}
