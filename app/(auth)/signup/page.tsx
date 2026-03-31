import { redirect } from "next/navigation";
import { signUpAction } from "@/app/_actions/auth";
import { AuthFormShell } from "@/app/_components/auth/auth-form-shell";
import { getAuthNotice, getGoogleAuthState } from "@/app/_lib/auth/google";
import { buildGoogleAuthPath, getPostAuthRedirect, resolveProtectedNextPath } from "@/app/_lib/auth/redirects";
import { getCurrentUserState } from "@/app/_lib/auth/session";

export default async function SignupPage(props: {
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
      title="Create a workspace for structured study."
      description="Account creation starts the private workspace that will hold each user's documents, summaries, flashcards, and quizzes. Google signup is prepared to route first-time OAuth users through onboarding."
      submitLabel="Create account"
      alternateHref="/login"
      alternateLabel="Sign in"
      alternateText="Already have access?"
      action={signUpAction}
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
