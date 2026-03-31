import type { ReactNode } from "react";
import { signOutAction } from "@/app/_actions/auth";
import { AppSidebar } from "@/app/_components/layout/app-sidebar";
import { requireOnboardedAppUser } from "@/app/_lib/auth/session";

export default async function ProtectedAppLayout({
  children,
}: {
  children: ReactNode;
}) {
  const user = await requireOnboardedAppUser();

  return (
    <div className="min-h-screen bg-background">
      <div className="mx-auto flex min-h-screen max-w-[1600px] flex-col lg:flex-row">
        <AppSidebar />
        <div className="flex min-h-screen flex-1 flex-col">
          <header className="flex items-center justify-between gap-4 border-b border-border/80 px-6 py-5 lg:px-8">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
                Protected app shell
              </p>
              <p className="mt-2 text-lg font-semibold text-foreground">
                Shared structure for dashboard and study tools
              </p>
            </div>
            <div className="flex items-center gap-3">
              <div className="hidden rounded-full border border-border bg-surface px-4 py-2 text-sm text-muted sm:block">
                {user.email}
              </div>
              <form action={signOutAction}>
                <button
                  type="submit"
                  className="rounded-full border border-success/20 bg-success/10 px-4 py-2 text-xs font-semibold uppercase tracking-[0.16em] text-success hover:bg-success/15"
                >
                  Sign out
                </button>
              </form>
            </div>
          </header>
          <main className="flex-1 px-6 py-8 lg:px-8">{children}</main>
        </div>
      </div>
    </div>
  );
}
