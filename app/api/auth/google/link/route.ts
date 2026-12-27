import { NextResponse, type NextRequest } from "next/server";
import { getGoogleAuthState } from "@/src/server/auth/google-config";
import { requireApiUser } from "@/src/server/guards/require-api-user";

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

  const auth = await requireApiUser(request, { mode: "redirect", next: "/settings" });

  if (!auth.ok) {
    return auth.response;
  }

  const { finalizeResponse, supabase } = auth;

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
    return finalizeResponse(back("google-link-unavailable"));
  }

  return finalizeResponse(NextResponse.redirect(data.url));
}
