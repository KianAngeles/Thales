"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { SiteMark } from "@/app/_components/layout/site-mark";

const navItems = [
  { href: "/dashboard", label: "Dashboard" },
  { href: "/documents", label: "Documents" },
  { href: "/study-partner", label: "Study Partner" },
  { href: "/flashcards", label: "Flashcards" },
  { href: "/quizzes", label: "Quizzes" },
  { href: "/settings", label: "Settings" },
];

export function AppSidebar() {
  const pathname = usePathname();

  return (
    <aside className="w-full border-b border-border/80 bg-surface/80 px-6 py-6 backdrop-blur-xl lg:min-h-screen lg:w-80 lg:border-r lg:border-b-0 lg:px-7">
      <div className="flex h-full flex-col gap-8">
        <SiteMark />
        <div className="surface-card rounded-[28px] p-5">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-muted">
            Workspace
          </p>
          <p className="mt-3 font-serif text-2xl text-foreground">
            Study workspace
          </p>
          <p className="mt-2 text-sm leading-7 text-muted">
            Documents, saved outputs, and study-partner chat now share one protected shell.
          </p>
        </div>
        <nav className="grid gap-2">
          {navItems.map((item) => {
            const active =
              pathname === item.href || pathname.startsWith(`${item.href}/`);

            return (
              <Link
                key={item.href}
                href={item.href}
                className={[
                  "rounded-2xl px-4 py-3 text-sm font-semibold",
                  active
                    ? "bg-primary text-white shadow-lg shadow-primary/20"
                    : "text-muted hover:bg-surface-strong hover:text-foreground",
                ].join(" ")}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="mt-auto rounded-[28px] border border-border bg-background/70 p-5">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-muted">
            Next phase
          </p>
          <p className="mt-3 text-lg font-semibold text-foreground">
            Progress tracking
          </p>
          <p className="mt-2 text-sm leading-7 text-muted">
            Core study workflows and chat now exist, so the next step is tracking
            summary, flashcard, quiz, and conversation activity over time.
          </p>
        </div>
      </div>
    </aside>
  );
}
