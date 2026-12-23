import { NextResponse, type NextRequest } from "next/server";
import { getAllowedAppUser, isInviteOnly } from "@/src/server/auth/access";
import { getGoogleAuthState } from "@/src/server/auth/google-config";
import {
  applyResponseCookies,
  createRouteHandlerSupabaseClient,
} from "@/src/lib/supabase/route-handler";

// Attaching Google to an account that already exists, which is a different
// thing from signing in with it. `signInWithOAuth` in ../route.ts starts a new
// session for whoever comes back; `linkIdentity` adds a provider to the session
// already in flight, and fails rather than switching accounts.
//
// This is the explicit flow the TODO in src/server/auth/users.ts asks for. Until
// it existed, a Google sign-in landing on an email that already belonged to
// another identity could only be refused as a `link-conflict`.

export async function GET(request: NextRequest) {
  const settingsUrl = new URL("/settings", request.url);

  function back(notice: string) {
    settingsUrl.searchParams.set("notice", notice);

    return NextResponse.redirect(settingsUrl);
  }

  if (!getGoogleAuthState().enabled) {
    return back("google-unavailable");
  }

  const response = NextResponse.next({ request });
  const supabase = createRouteHandlerSupabaseClient(request, response);

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.redirect(new URL("/login?next=/settings", request.url));
  }

  // This route reads the session itself, so the API guard's refusal isn't here.
  if (isInviteOnly()) {
    const { appUser, refused } = await getAllowedAppUser(user);

    if (!appUser) {
      const loginUrl = new URL("/login", request.url);
      loginUrl.searchParams.set("notice", refused ? "invite-only" : "google-link-review");
      return applyResponseCookies(response, NextResponse.redirect(loginUrl));
    }
  }

  const callbackUrl = new URL("/api/auth/callback", request.url);
  // The notice rides back on `next` because the callback is shared with plain
  // sign-in and has no idea it was a link that started this.
  callbackUrl.searchParams.set("next", "/settings?notice=google-linked");

  const { data, error } = await supabase.auth.linkIdentity({
    provider: "google",
    options: {
      redirectTo: callbackUrl.toString(),
      skipBrowserRedirect: true,
    },
  });

  if (error || !data.url) {
    // The most likely cause by far is manual linking being switched off for the
    // Supabase project, which is a console setting rather than anything this
    // code can fix or detect in advance.
    return applyResponseCookies(response, back("google-link-unavailable"));
  }

  return applyResponseCookies(response, NextResponse.redirect(data.url));
}
