import { redirect } from "next/navigation";
import { signInAction } from "@/app/_actions/auth";
import { AuthFormShell } from "@/app/_components/auth/auth-form-shell";
import { getAuthNotice, getGoogleAuthState } from "@/app/_lib/auth/google";
import { buildGoogleAuthPath, getPostAuthRedirect, resolveProtectedNextPath } from "@/app/_lib/auth/redirects";
import { getCurrentUserState } from "@/app/_lib/auth/session";

export default async function LoginPage(props: {
  searchParams: Promise<{ notice?: string; next?: string }>;
}) {
  const searchParams = await props.searchParams;
  const next = resolveProtectedNextPath(searchParams.next, "");
  const currentUser = await getCurrentUserState();

  if (currentUser?.appUser) {
    redirect(
      getPostAuthRedirect({
        next,
        onboardingCompleted: currentUser.appUser.onboardingCompleted,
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
