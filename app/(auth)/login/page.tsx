import { redirect } from "next/navigation";
import { signInAction } from "@/src/features/auth/actions/auth";
import { AuthFormShell } from "@/src/features/auth/ui/auth-form-shell";
import { getGoogleAuthState } from "@/src/server/auth/google-config";
import { getAuthNotice } from "@/src/features/auth/domain/notices";
import { buildGoogleAuthPath, getPostAuthRedirect, resolveAppNextPath } from "@/src/server/auth/redirects";
import { isInviteOnly } from "@/src/server/auth/access";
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
  const inviteOnly = isInviteOnly();
  // A refused student always learns why, even when a page's own redirect got
  // here first with no notice.
  const notice = currentUser?.refused ? "invite-only" : searchParams.notice;

  return (
    <AuthFormShell
      title="Sign in"
      description={
        inviteOnly
          ? "Thales is invite-only for now. Sign in with the Google account that was invited."
          : "Your documents, saved study material and chats are where you left them."
      }
      submitLabel="Sign in"
      alternateHref="/signup"
      alternateLabel="Create an account"
      alternateText="Need a workspace?"
      action={signInAction}
      notice={getAuthNotice(notice)}
      next={next}
      googleOnly={inviteOnly}
      googleAuth={{
        enabled: googleAuthState.enabled,
        disabledReason: googleAuthState.disabledReason,
        redirectHref: buildGoogleAuthPath(next),
      }}
    />
  );
}
