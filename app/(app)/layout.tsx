import type { ReactNode } from "react";
import { AskWidgetProvider } from "@/app/_components/chat-widget/ask-widget-context";
import { ChatWidget } from "@/app/_components/chat-widget/chat-widget";
import { AppSidebar } from "@/app/_components/layout/app-sidebar";
import { requireOnboardedAppUser } from "@/app/_lib/auth/session";
import { listStudyPartnerSessionsForCurrentUser } from "@/app/_lib/study-partner";

export default async function ProtectedAppLayout({
  children,
}: {
  children: ReactNode;
}) {
  const [appUser, chats] = await Promise.all([
    requireOnboardedAppUser(),
    listStudyPartnerSessionsForCurrentUser(),
  ]);

  return (
    <AskWidgetProvider>
      <div className="min-h-screen bg-background">
        <div className="flex min-h-screen w-full flex-col lg:flex-row">
          <AppSidebar chats={chats} userEmail={appUser.email} />
          <main className="flex-1 px-6 py-8 lg:px-8">{children}</main>
        </div>
        <ChatWidget />
      </div>
    </AskWidgetProvider>
  );
}
