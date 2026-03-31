import type { ReactNode } from "react";
import { Badge } from "@/app/_components/ui/badge";
import { SiteMark } from "@/app/_components/layout/site-mark";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-background">
      <div className="grid min-h-screen lg:grid-cols-[1.05fr_0.95fr]">
        <section className="grid-fade relative hidden overflow-hidden border-r border-border/70 px-10 py-12 lg:flex lg:flex-col">
          <div className="relative z-10 flex h-full flex-col">
            <SiteMark />
            <div className="mt-24 max-w-xl space-y-6">
              <Badge tone="success">Auth foundation</Badge>
              <h1 className="text-6xl leading-tight">
                Secure entry for focused, document-driven study sessions.
              </h1>
              <p className="text-lg leading-8 text-muted">
                This route group now handles the dedicated auth experience with
                real Supabase session handling and protected-app redirects.
              </p>
            </div>
            <div className="mt-auto grid gap-4">
              <div className="rounded-[28px] border border-border bg-surface/80 p-6">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
                  Current auth state
                </p>
                <p className="mt-3 text-lg font-semibold text-foreground">
                  Session gating with onboarding readiness
                </p>
                <p className="mt-2 text-sm leading-7 text-muted">
                  These routes now support credentials auth, conditional Google
                  entry, and an onboarding gate without redesigning the auth
                  shell.
                </p>
              </div>
            </div>
          </div>
        </section>
        <main className="flex min-h-screen items-center justify-center px-6 py-12 sm:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}
