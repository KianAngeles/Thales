import type { ReactNode } from "react";
import { Badge } from "@/app/_components/ui/badge";
import { SiteMark } from "@/app/_components/layout/site-mark";

const authHighlights = [
  {
    title: "Private documents",
    description: "Every source stays scoped to the signed-in workspace.",
  },
  {
    title: "Saved study outputs",
    description: "Summaries, flashcards, and quizzes reopen instead of disappearing.",
  },
  {
    title: "Grounded chat",
    description: "Study Partner supports general and document-attached conversations.",
  },
];

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-background">
      <div className="grid min-h-screen lg:grid-cols-[1.05fr_0.95fr]">
        <section className="grid-fade relative hidden overflow-hidden border-r border-border/70 px-10 py-12 lg:flex lg:flex-col">
          <div className="relative z-10 flex h-full flex-col">
            <SiteMark />
            <div className="mt-24 max-w-xl space-y-6">
              <Badge tone="success">Workspace access</Badge>
              <h1 className="text-6xl leading-tight">
                Secure entry for focused, document-driven study sessions.
              </h1>
              <p className="text-lg leading-8 text-muted">
                Sign-in and sign-up now connect directly to the live document
                workspace, saved study outputs, progress tracking, and Study Partner
                chat.
              </p>
            </div>
            <div className="mt-auto grid gap-4">
              <div className="rounded-[28px] border border-border bg-surface/80 p-6">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
                  Current auth state
                </p>
                <p className="mt-3 text-lg font-semibold text-foreground">
                  Credentials, conditional Google auth, and onboarding gate
                </p>
                <p className="mt-2 text-sm leading-7 text-muted">
                  Access stays separate from study data, while the protected app
                  keeps document ownership and saved outputs tied to the right user.
                </p>
              </div>
              <div className="grid gap-4 xl:grid-cols-3">
                {authHighlights.map((item) => (
                  <div
                    key={item.title}
                    className="rounded-[24px] border border-border bg-surface/70 p-5"
                  >
                    <p className="text-sm font-semibold text-foreground">
                      {item.title}
                    </p>
                    <p className="mt-2 text-sm leading-7 text-muted">
                      {item.description}
                    </p>
                  </div>
                ))}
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
