import { redirect } from "next/navigation";
import { signUpAction } from "@/src/features/auth/actions/auth";
import { AuthFormShell } from "@/src/features/auth/ui/auth-form-shell";
import { getGoogleAuthState } from "@/src/server/auth/google-config";
import { getAuthNotice } from "@/src/features/auth/domain/notices";
import { buildGoogleAuthPath, getPostAuthRedirect, resolveAppNextPath } from "@/src/server/auth/redirects";
import { isInviteOnly } from "@/src/server/auth/access";
import { getCurrentUserState } from "@/src/server/auth/session";

export default async function SignupPage(props: {
  searchParams: Promise<{ notice?: string; next?: string }>;
}) {
  const searchParams = await props.searchParams;
  const next = resolveAppNextPath(searchParams.next, "");

  // Nothing to sign up for: an invited student's account is made when they
  // sign in with Google.
  if (isInviteOnly()) {
    redirect(next ? `/login?next=${encodeURIComponent(next)}` : "/login");
  }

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
      title="Create an account"
      description="A private workspace for your documents, flashcards, quizzes and chats."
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
        redirectHref: buildGoogleAuthPath(next),
      }}
    />
  );
}
