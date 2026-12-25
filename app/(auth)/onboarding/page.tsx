import { redirect } from "next/navigation";
import { signOutAction } from "@/src/features/auth/actions/auth";
import { getAuthNotice } from "@/src/features/auth/domain/notices";
import { listOwnPdfs } from "@/src/features/documents/server/own-pdfs";
import { mayUseApp } from "@/src/features/legal/domain/agreement";
import { AgreementForm } from "@/src/features/legal/ui/agreement-form";
import { OwnPdfs } from "@/src/features/legal/ui/own-pdfs";
import { getStartPathForUser } from "@/src/features/settings/server/read";
import { DeleteMyAccount } from "@/src/features/settings/ui/data-privacy-rows";
import { isSupabaseAdminConfigured } from "@/src/lib/supabase/admin";
import { needsInvite } from "@/src/server/auth/access";
import { getSignedInRedirect, resolveAppNextPath } from "@/src/server/auth/redirects";
import { getCurrentUserState } from "@/src/server/auth/session";
import { Button, buttonVariants } from "@/src/ui/button";

/** The notices that send someone to this step. The rest are for signing in. */
const STEP_NOTICES = ["terms-changed", "file-unavailable"];

export default async function OnboardingPage(props: {
  searchParams: Promise<{ next?: string; notice?: string }>;
}) {
  const searchParams = await props.searchParams;
  const next = resolveAppNextPath(searchParams.next, "");
  const currentUser = await getCurrentUserState();

  if (!currentUser?.authUser) {
    redirect("/login");
  }

  if (currentUser.refused) {
    redirect("/login?notice=invite-only");
  }

  if (!currentUser.appUser) {
    redirect("/login?notice=google-link-review");
  }

  if (mayUseApp(currentUser.appUser)) {
    redirect(getSignedInRedirect(next, await getStartPathForUser(currentUser.appUser.id)));
  }

  const notice = STEP_NOTICES.includes(searchParams.notice ?? "") ? getAuthNotice(searchParams.notice) : undefined;
  const pdfs = await listOwnPdfs(currentUser.appUser.id);
  // Not on a phone, where each choice has its own line.
  const separator = <span aria-hidden="true" className="hidden text-faint sm:inline">·</span>;

  return (
    <div className="w-full max-w-[420px]">
      <h1 className="text-title font-semibold text-foreground">Welcome to Thales</h1>
      <p className="mt-1.5 break-words text-ui text-muted">
        Signed in as <span className="text-foreground">{currentUser.appUser.email}</span>.
      </p>

      {notice ? (
        <p role="alert" className="mt-5 rounded-panel border border-warning/45 px-3.5 py-2.5 text-ui text-warning">
          {notice.message}
        </p>
      ) : null}

      <AgreementForm next={next} />

      {/* For someone who won't agree. These and their PDFs work without agreeing. */}
      <div role="group" aria-label="Other choices" className="mt-4 flex flex-col items-center gap-3 sm:flex-row sm:flex-wrap sm:justify-center sm:gap-0">
        <form action={signOutAction}>
          <Button type="submit" variant="ghost" size="sm">
            Sign out
          </Button>
        </form>
        {separator}
        {/* A plain link, as in Settings: the answer is a file to save. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/api/export" className={buttonVariants({ variant: "ghost", size: "sm" })}>
          Download my data
        </a>
        {separator}
        <DeleteMyAccount
          accountDeletionEnabled={isSupabaseAdminConfigured()}
          needsNewInvite={needsInvite(currentUser.appUser.email)}
        />
      </div>

      <OwnPdfs pdfs={pdfs} />
    </div>
  );
}
