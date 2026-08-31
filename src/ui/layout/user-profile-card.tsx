"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOutAction } from "@/src/features/auth/actions/auth";
import { displayNameOrEmail } from "@/src/features/settings/domain/display-name";
import { UsageSummary } from "@/src/features/usage/ui/usage-summary";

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
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  // Called before the signed-out branch below so hook order stays stable.
  const pathname = usePathname();

  useEffect(() => {
    if (!open) {
      return;
    }

    function handlePointerDown(event: MouseEvent) {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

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
          title={collapsed ? "Sign in" : undefined}
          aria-label={collapsed ? "Sign in" : undefined}
          className={[
            "flex items-center rounded-2xl border border-primary bg-primary text-white transition-colors hover:bg-primary-strong",
            collapsed
              ? "mx-auto size-10 justify-center p-0"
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
    <div ref={containerRef} className="relative shrink-0">
      <div
        className={[
          "absolute bottom-full z-20 mb-2 origin-bottom rounded-2xl border border-border/70 bg-surface p-1.5 shadow-[var(--shadow)] transition-all duration-150 ease-out",
          collapsed ? "left-0 w-48" : "inset-x-0",
          open
            ? "translate-y-0 scale-100 opacity-100"
            : "pointer-events-none translate-y-1 scale-95 opacity-0",
        ].join(" ")}
      >
        <p className="truncate px-3 pb-1.5 pt-2 text-xs leading-5 text-muted">
          {email}
        </p>

        <div className="my-1 h-px bg-border/70" />

        <UsageSummary />

        <div className="my-1 h-px bg-border/70" />

        <div role="menu">
          <Link
            href="/settings"
            role="menuitem"
            onClick={() => setOpen(false)}
            className="flex items-center rounded-xl px-3 py-2.5 text-sm font-medium text-foreground hover:bg-surface-strong"
          >
            Settings
          </Link>
          <form action={signOutAction}>
            {/* So signing out leaves you on this page, signed out, rather than
                at a login form. */}
            <input type="hidden" name="pathname" value={pathname} />
            <button
              type="submit"
              role="menuitem"
              className="flex w-full items-center rounded-xl px-3 py-2.5 text-left text-sm font-medium text-error hover:bg-error/10"
            >
              Sign out
            </button>
          </form>
        </div>
      </div>

      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-haspopup="menu"
        title={collapsed ? label : undefined}
        aria-label={collapsed ? `Account menu for ${label}` : undefined}
        className={[
          "flex items-center rounded-2xl text-left transition-colors hover:bg-surface-strong",
          collapsed ? "mx-auto size-10 justify-center p-0" : "w-full gap-3 px-3 py-1.5",
        ].join(" ")}
      >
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
              className={[
                "size-4 shrink-0 text-muted transition-transform duration-150",
                open ? "rotate-180" : "rotate-0",
              ].join(" ")}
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
      </button>
    </div>
  );
}
