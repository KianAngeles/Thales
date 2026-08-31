import { redirect } from "next/navigation";
import { signUpAction } from "@/src/features/auth/actions/auth";
import { AuthFormShell } from "@/src/features/auth/ui/auth-form-shell";
import { getGoogleAuthState } from "@/src/server/auth/google-config";
import { getAuthNotice } from "@/src/features/auth/domain/notices";
import { buildGoogleAuthPath, getPostAuthRedirect, resolveAppNextPath } from "@/src/server/auth/redirects";
import { getCurrentUserState } from "@/src/server/auth/session";

export default async function SignupPage(props: {
  searchParams: Promise<{ notice?: string; next?: string }>;
}) {
  const searchParams = await props.searchParams;
  const next = resolveAppNextPath(searchParams.next, "");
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
      description="Account creation opens a private study workspace for documents, saved outputs, progress tracking, and persistent chat. First-time Google users still route through onboarding before full access."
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
