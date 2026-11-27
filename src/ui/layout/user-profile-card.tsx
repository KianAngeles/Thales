"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOutAction } from "@/src/features/auth/actions/auth";
import { displayNameOrEmail } from "@/src/features/settings/domain/display-name";
import { UsageSummary } from "@/src/features/usage/ui/usage-summary";
import { sidebarFocus, sidebarHover, sidebarMenuItems } from "@/src/ui/layout/sidebar-controls";
import { Menu, MenuItem, MenuLinkItem } from "@/src/ui/menu";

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
            `flex min-h-11 items-center rounded-xl bg-primary/10 text-primary hover:bg-primary/15 ${sidebarFocus}`,
            collapsed
              ? "mx-auto size-11 justify-center p-0"
              : "w-full justify-center gap-2 px-3 py-2.5",
          ].join(" ")}
        >
          {collapsed ? (
            <span className="text-sm font-semibold">→</span>
          ) : (
            <span className="text-sm font-semibold">Sign in</span>
          )}
        </Link>
        {!collapsed ? (
          <p className="mt-2 text-center text-xs leading-5 text-muted">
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

  return (
    <Menu
      triggerLabel={`Account menu for ${label}`}
      side="top"
      align={collapsed ? "start" : "end"}
      wrapperClassName="shrink-0"
      panelClassName={`${collapsed ? "w-48" : "inset-x-0 w-auto"} ${sidebarMenuItems}`}
      triggerClassName={[
        `group flex min-h-11 items-center rounded-xl text-left ${sidebarFocus} ${sidebarHover}`,
        collapsed
          ? "mx-auto size-11 justify-center p-0"
          : "w-full gap-3 px-3 py-1.5",
      ].join(" ")}
      trigger={
        <>
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/12 text-sm font-semibold text-primary">
          {initial}
        </span>
        {!collapsed ? (
          <>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold text-foreground">
                {label}
              </span>
              <span className="block text-xs text-muted">Manage account</span>
            </span>
            <svg
              viewBox="0 0 20 20"
              fill="none"
              aria-hidden="true"
              className="size-4 shrink-0 text-muted transition-transform duration-150 group-aria-expanded:rotate-180 motion-reduce:transition-none"
            >
              <path
                d="M5.5 12l4.5-4.5 4.5 4.5"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </>
        ) : null}
        </>
      }
      header={
        <>
          <p className="truncate px-3 pb-1.5 pt-2 text-xs leading-5 text-muted">
            {email}
          </p>
          <div className="my-1 h-px bg-border/70" />
          <UsageSummary />
          <div className="my-1 h-px bg-border/70" />
        </>
      }
    >
      <MenuLinkItem href="/settings">Settings</MenuLinkItem>
      <form action={signOutAction}>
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
