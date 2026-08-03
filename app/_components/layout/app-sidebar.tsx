"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { SVGProps } from "react";
import { SiteMark } from "@/app/_components/layout/site-mark";
import { UserProfileCard } from "@/app/_components/layout/user-profile-card";
import type { StudyPartnerSessionSummary } from "@/app/_lib/study-partner";

function PlusIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

function DashboardIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" stroke="currentColor" strokeWidth="1.5" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" stroke="currentColor" strokeWidth="1.5" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" stroke="currentColor" strokeWidth="1.5" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="1.5" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

function DocumentsIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M7 3.5h6.5L18 8v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4.5A1 1 0 0 1 7 3.5Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path d="M13.5 3.5V8H18" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M9 13h6M9 16.5h6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

function FlashcardsIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M7.5 3.5h9a2 2 0 0 1 2 2V13"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <rect x="4.5" y="7.5" width="13" height="13" rx="2" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

function QuizzesIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <rect x="4" y="3.5" width="16" height="17" rx="2" stroke="currentColor" strokeWidth="1.5" />
      <path
        d="M8.25 11.25 10 13l3.75-4"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M8.25 16h7.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

const navItems = [
  { href: "/dashboard", label: "Dashboard", icon: DashboardIcon },
  { href: "/documents", label: "Documents", icon: DocumentsIcon },
  { href: "/flashcards", label: "Flashcards", icon: FlashcardsIcon },
  { href: "/quizzes", label: "Quizzes", icon: QuizzesIcon },
];

type AppSidebarProps = {
  chats: StudyPartnerSessionSummary[];
  userEmail: string;
};

export function AppSidebar({ chats, userEmail }: AppSidebarProps) {
  const pathname = usePathname();

  return (
    <aside className="flex w-full flex-col border-b border-border/80 bg-surface/80 px-6 py-6 backdrop-blur-xl lg:sticky lg:top-0 lg:h-screen lg:w-80 lg:self-start lg:border-r lg:border-b-0 lg:px-7">
      <div className="shrink-0">
        <SiteMark />
      </div>

      <div className="mt-7 shrink-0">
        <nav className="grid gap-1">
          <Link
            href="/study-partner"
            className="flex items-center gap-3 rounded-2xl px-4 py-3 text-sm font-semibold text-muted hover:bg-surface-strong hover:text-foreground"
          >
            <PlusIcon className="size-[18px] shrink-0" />
            New chat
          </Link>

          {navItems.map((item) => {
            const active =
              pathname === item.href || pathname.startsWith(`${item.href}/`);
            const Icon = item.icon;

            return (
              <Link
                key={item.href}
                href={item.href}
                className={[
                  "flex items-center gap-3 rounded-2xl px-4 py-3 text-sm font-semibold",
                  active
                    ? "bg-primary text-white shadow-lg shadow-primary/20"
                    : "text-muted hover:bg-surface-strong hover:text-foreground",
                ].join(" ")}
              >
                <Icon className="size-[18px] shrink-0" />
                {item.label}
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="mt-7 flex min-h-0 flex-1 flex-col">
        <p className="shrink-0 px-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-muted">
          Your chats
        </p>

        <div className="mt-3 min-h-0 flex-1 overflow-y-auto pr-1">
          {chats.length === 0 ? (
            <p className="px-2 py-3 text-sm leading-6 text-muted">
              No conversations yet. Start a new chat to see it here.
            </p>
          ) : (
            <div className="grid gap-1">
              {chats.map((chat) => (
                <Link
                  key={chat.id}
                  href={`/study-partner?session=${chat.id}`}
                  className="truncate rounded-xl px-3 py-2.5 text-sm text-foreground/90 hover:bg-surface-strong hover:text-foreground"
                  title={chat.title}
                >
                  {chat.title}
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="mt-4 shrink-0 border-t border-border/70 pt-4">
        <UserProfileCard email={userEmail} />
      </div>
    </aside>
  );
}