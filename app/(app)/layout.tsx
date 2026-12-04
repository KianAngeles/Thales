import type { ReactNode } from "react";
import { AskWidgetProvider } from "@/src/features/study-partner/ui/widget/ask-widget-context";
import { ChatWidget } from "@/src/features/study-partner/ui/widget/chat-widget";
import { AppSidebar } from "@/src/ui/layout/app-sidebar";
import { SignInPromptProvider } from "@/src/features/auth/ui/sign-in-prompt";
import { TimeZoneSync } from "@/src/ui/app/time-zone-sync";
import { UsageProvider } from "@/src/features/usage/ui/usage-context";
import { resolveAppShellViewer } from "@/src/server/auth/session";
import { readPreferencesForCurrentUser } from "@/src/features/settings/server/read";
import { listStudyPartnerSessionsForCurrentUser } from "@/src/features/study-partner/server/sessions";
import { getUsageSnapshotForUser } from "@/src/features/usage/server/period";
import { getSidebarCounts } from "@/src/server/navigation/sidebar-counts";

export default async function AppShellLayout({
  children,
  modal,
}: {
  children: ReactNode;
  /** The overlay slot. Empty on every URL except an intercepted /settings. */
  modal: ReactNode;
}) {
  // Anonymous visitors get this shell read-only. The two in-between states —
  // signed in without an app user, and signed in mid-onboarding — redirect
  // inside resolveAppShellViewer rather than being shown a "sign in" prompt
  // they have already satisfied.
  const [viewer, chats] = await Promise.all([
    resolveAppShellViewer(),
    listStudyPartnerSessionsForCurrentUser(),
  ]);

  const appUser = viewer.status === "signedIn" ? viewer.appUser : null;

  // Read after the viewer rather than alongside it: an anonymous visitor
  // has no allowance to read, and opening a period for one would create a
  // row for a user that does not exist.
  const [usage, counts] = await Promise.all([
    appUser ? getUsageSnapshotForUser(appUser.id, appUser.timeZone) : null,
    getSidebarCounts(appUser),
  ]);

  // An anonymous visitor gets the defaults, which keep the widget on: it is
  // one of the things this shell is browsable read-only in order to show.
  const preferences = await readPreferencesForCurrentUser();

  return (
    <SignInPromptProvider signedIn={Boolean(appUser)}>
      <UsageProvider initialUsage={usage}>
        <AskWidgetProvider>
          <div className="min-h-screen bg-background">
            <div className="flex min-h-screen w-full flex-col lg:flex-row">
              <AppSidebar
                chats={chats}
                counts={counts}
                userEmail={appUser?.email ?? null}
                userDisplayName={appUser?.displayName ?? null}
              />
              {/* min-w-0 is load-bearing: a flex item defaults to min-width:auto,
                  so without it any wide child (a scrolling grid, a code block, a
                  table) pushes this column past the viewport instead of letting
                  its own scroll container handle the overflow. */}
              <main className="min-w-0 flex-1 px-6 pt-8 pb-24 lg:px-8 lg:pb-8">{children}</main>
            </div>
            {/* Gated by not mounting it, the way TimeZoneSync below is, rather
                than by hiding it in CSS: turned off, the widget's client code
                never reaches the browser at all. */}
            {preferences.floatingAskWidget ? (
              <ChatWidget preferredProvider={preferences.preferredProvider} />
            ) : null}
            {/* Rendered here rather than inside <main>: a modal is fixed to
                the viewport, and .surface-card sets backdrop-filter, which
                would make any card an overlay landed in its containing block
                and pin it to the card instead. Still inside the providers, so
                anything in the overlay can read usage and the sign-in prompt. */}
            {modal}
            {/*
              Only for signed-in users. Its effect fires syncTimeZoneAction on
              every load, and anonymously the "already stored" guard can never
              match, so it would call a server action that redirects — bouncing
              a visitor off the page they just landed on.
            */}
            {appUser ? <TimeZoneSync storedTimeZone={appUser.timeZone} /> : null}
          </div>
        </AskWidgetProvider>
      </UsageProvider>
    </SignInPromptProvider>
  );
}
