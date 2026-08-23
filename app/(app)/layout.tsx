import type { ReactNode } from "react";
import { AskWidgetProvider } from "@/app/_components/chat-widget/ask-widget-context";
import { ChatWidget } from "@/app/_components/chat-widget/chat-widget";
import { AppSidebar } from "@/app/_components/layout/app-sidebar";
import { SignInPromptProvider } from "@/app/_components/auth/sign-in-prompt";
import { TimeZoneSync } from "@/app/_components/app/time-zone-sync";
import { UsageProvider } from "@/app/_components/usage/usage-context";
import { resolveAppShellViewer } from "@/app/_lib/auth/session";
import { listStudyPartnerSessionsForCurrentUser } from "@/app/_lib/study-partner";
import { readUsageSnapshot } from "@/app/_lib/usage/period";

export default async function AppShellLayout({
  children,
}: {
  children: ReactNode;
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
  const usage = appUser
    ? await readUsageSnapshot({ userId: appUser.id, timeZone: appUser.timeZone })
    : null;

  return (
    <SignInPromptProvider signedIn={Boolean(appUser)}>
      <UsageProvider initialUsage={usage}>
        <AskWidgetProvider>
          <div className="min-h-screen bg-background">
            <div className="flex min-h-screen w-full flex-col lg:flex-row">
              <AppSidebar chats={chats} userEmail={appUser?.email ?? null} />
              {/* min-w-0 is load-bearing: a flex item defaults to min-width:auto,
                  so without it any wide child (a scrolling grid, a code block, a
                  table) pushes this column past the viewport instead of letting
                  its own scroll container handle the overflow. */}
              <main className="min-w-0 flex-1 px-6 py-8 lg:px-8">{children}</main>
            </div>
            <ChatWidget />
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
