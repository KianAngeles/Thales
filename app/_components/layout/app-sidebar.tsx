"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOutAction } from "@/app/_actions/auth";
import { SiteMark } from "@/app/_components/layout/site-mark";

const navItems = [
  { href: "/dashboard", label: "Dashboard" },
  { href: "/documents", label: "Documents" },
  { href: "/flashcards", label: "Flashcards" },
  { href: "/quizzes", label: "Quizzes" },
  { href: "/settings", label: "Settings" },
  { href: "/study-partner", label: "Your Chats" },
];

export function AppSidebar() {
  const pathname = usePathname();

  return (
    <aside className="w-full border-b border-border/80 bg-surface/80 px-6 py-6 backdrop-blur-xl lg:sticky lg:top-0 lg:h-screen lg:w-80 lg:self-start lg:overflow-y-auto lg:border-r lg:border-b-0 lg:px-7">
      <div className="flex h-full flex-col gap-8">
        <SiteMark />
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
        <div className="mt-auto border-t border-border/70 pt-6">
          <form action={signOutAction}>
            <button
              type="submit"
              className="inline-flex h-11 w-full items-center justify-center rounded-full border border-success/20 bg-success/10 px-5 text-xs font-semibold uppercase tracking-[0.16em] text-success hover:bg-success/15"
            >
              Sign out
            </button>
          </form>
        </div>
      </div>
    </aside>
  );
}
