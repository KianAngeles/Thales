"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOutAction } from "@/src/features/auth/actions/auth";
import { displayNameOrEmail } from "@/src/features/settings/domain/display-name";
import { ReportProblemLink } from "@/src/features/support/ui/report-problem-link";
import { UsageSummary } from "@/src/features/usage/ui/usage-summary";
import { useUsage } from "@/src/features/usage/ui/usage-context";
import { trackAction } from "@/src/ui/app/pending-actions";
import { sidebarFocus, sidebarHover, sidebarMenuItems } from "@/src/ui/layout/sidebar-controls";
import { Menu, MenuItem, menuLinkClassName, MenuLinkItem } from "@/src/ui/menu";

type UserProfileCardProps = {
  /** Null when nobody is signed in — the shell is browsable either way. */
  email: string | null;
  /** What the user asked to be called. Null falls back to the email. */
  displayName?: string | null;
  collapsed?: boolean;
};

export function UserProfileCard({
  email,
  displayName = null,
  collapsed = false,
}: UserProfileCardProps) {
  // Called before the signed-out branch below so hook order stays stable.
  const pathname = usePathname();
  const { usage } = useUsage();

  // Signed out, this becomes a way in rather than an account menu. No Settings
  // link (that route still redirects, so it would be a dead end) and nothing
  // to sign out of.
  //
  // Deliberately no `next`. Signing out leaves you where you were, so this
  // button would otherwise always carry the page you happened to be standing
  // on — and an explicit `next` outranks the start page preference, which made
  // that setting unreachable through the only route most people sign in by.
  // Somewhere the user actually asked for still wins: the bounces off
  // /documents/[id], /quizzes, and /study-partner build their own `next`, and
  // so does the sign-in prompt raised mid-task.
  if (!email) {
    return (
      <div className="shrink-0">
        <Link
          href="/login"
          aria-label={collapsed ? "Sign in" : undefined}
          className={[
            `flex items-center rounded-control border border-border-strong text-ui font-medium text-foreground hover:border-border-stronger hover:bg-surface ${sidebarFocus}`,
            collapsed
              ? "mx-auto size-9 justify-center p-0"
              : "h-11 w-full justify-center gap-2 px-3 lg:h-8",
          ].join(" ")}
        >
          {collapsed ? <span aria-hidden="true">→</span> : <span>Sign in</span>}
        </Link>
        {!collapsed ? (
          <p className="mt-2 px-1 text-center text-meta leading-5 text-faint">
            Sign in to save documents, decks and quizzes.
          </p>
        ) : null}
      </div>
    );
  }

  // The name is what the user chose to be called, so it is what the trigger
  // shows and what the avatar letter comes from. The email still has to be
  // reachable — it is how you tell two accounts apart — so the popover prints
  // it, which is also the only place it can appear while the rail is collapsed.
  const label = displayNameOrEmail(displayName, email);
  const initial = label.trim().charAt(0).toUpperCase() || "?";
  const credits =
    usage === null ? null : new Intl.NumberFormat("en-US").format(usage.remainingCredits);

  return (
    <Menu
      triggerLabel={`Account menu for ${label}`}
      side="top"
      align={collapsed ? "start" : "end"}
      wrapperClassName="shrink-0"
      panelClassName={`${collapsed ? "w-48" : "inset-x-0 w-auto"} ${sidebarMenuItems}`}
      triggerClassName={[
        `group flex items-center rounded-row text-left ${sidebarFocus} ${sidebarHover}`,
        collapsed
          ? "mx-auto size-9 justify-center p-0"
          : "min-h-11 w-full gap-2.5 px-2 py-1 lg:min-h-9",
      ].join(" ")}
      trigger={
        <>
        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-border-strong text-label font-semibold text-foreground">
          {initial}
        </span>
        {!collapsed ? (
          <>
            <span className="min-w-0 flex-1 truncate text-ui text-muted">{label}</span>
            {/* Today's allowance, left. The full meter is one click away in
                the menu; the row only needs the number. */}
            {credits !== null ? (
              <span
                className="shrink-0 font-mono text-label text-faint"
                title={`${credits} credits left today`}
              >
                {credits} credits
                <span className="sr-only"> left today</span>
              </span>
            ) : null}
          </>
        ) : null}
        </>
      }
      header={
        <>
          <p className="truncate px-2.5 pb-1.5 pt-2 font-mono text-meta leading-5 text-faint">
            {email}
          </p>
          <div className="my-1 h-px bg-border" />
          <UsageSummary />
          <div className="my-1 h-px bg-border" />
        </>
      }
    >
      <MenuLinkItem href="/settings">Settings</MenuLinkItem>
      <ReportProblemLink role="menuitem" className={menuLinkClassName} />
      <form action={(formData) => trackAction(signOutAction(formData))}>
        {/* So signing out leaves you on this page, signed out, rather than at a
            login form. */}
        <input type="hidden" name="pathname" value={pathname} />
        <MenuItem type="submit" tone="danger" onSelect={() => undefined}>
          Sign out
        </MenuItem>
      </form>
    </Menu>
  );
}
