import { redirect } from "next/navigation";
import { signInAction } from "@/src/features/auth/actions/auth";
import { AuthFormShell } from "@/src/features/auth/ui/auth-form-shell";
import { getGoogleAuthState } from "@/src/server/auth/google-config";
import { getAuthNotice } from "@/src/features/auth/domain/notices";
import { buildGoogleAuthPath, getPostAuthRedirect, resolveAppNextPath } from "@/src/server/auth/redirects";
import { getCurrentUserState } from "@/src/server/auth/session";
import { getStartPathForUser } from "@/src/features/settings/server/read";

export default async function LoginPage(props: {
  searchParams: Promise<{ notice?: string; next?: string }>;
}) {
  const searchParams = await props.searchParams;
  const next = resolveAppNextPath(searchParams.next, "");
  const currentUser = await getCurrentUserState();

  // Already signed in: this page has nothing to offer, so send them on with the
  // same rules a fresh sign-in follows, start page included.
  if (currentUser?.appUser) {
    redirect(
      getPostAuthRedirect({
        next,
        onboardingCompleted: currentUser.appUser.onboardingCompleted,
        fallback: await getStartPathForUser(currentUser.appUser.id),
      }),
    );
  }

  const googleAuthState = getGoogleAuthState();

  return (
    <AuthFormShell
      title="Return to your study workspace."
      description="Sign in reconnects your private documents, saved summaries, flashcards, quizzes, progress history, and Study Partner sessions through the Supabase-backed workspace flow."
      submitLabel="Sign in"
      alternateHref="/signup"
      alternateLabel="Create an account"
      alternateText="Need a workspace?"
      action={signInAction}
      notice={getAuthNotice(searchParams.notice)}
      next={next}
      googleAuth={{
        enabled: googleAuthState.enabled,
        disabledReason: googleAuthState.disabledReason,
        popupHref: buildGoogleAuthPath(next, { popup: true }),
        redirectHref: buildGoogleAuthPath(next),
      }}
    />
  );
}
