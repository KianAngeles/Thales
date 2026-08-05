"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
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

function SearchIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <circle cx="10.5" cy="10.5" r="6.5" stroke="currentColor" strokeWidth="1.6" />
      <path d="M20 20l-4.35-4.35" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function XIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function CollapseIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M11 6l-6 6 6 6M18 6l-6 6 6 6"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const navItems = [
  { href: "/dashboard", label: "Dashboard", icon: DashboardIcon },
  { href: "/documents", label: "Documents", icon: DocumentsIcon },
  { href: "/flashcards", label: "Flashcards", icon: FlashcardsIcon },
  { href: "/quizzes", label: "Quizzes", icon: QuizzesIcon },
];

const navLinkClassName =
  "flex items-center rounded-xl text-sm font-semibold transition-colors";

type AppSidebarProps = {
  chats: StudyPartnerSessionSummary[];
  userEmail: string;
};

export function AppSidebar({ chats, userEmail }: AppSidebarProps) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (searchOpen) {
      searchInputRef.current?.focus();
    }
  }, [searchOpen]);

  function closeSearch() {
    setSearchOpen(false);
    setSearchQuery("");
  }

  const filteredChats = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    if (!query) {
      return chats;
    }

    return chats.filter((chat) => {
      const latestMessage = chat.messages[0]?.content ?? "";
      return (
        chat.title.toLowerCase().includes(query) ||
        latestMessage.toLowerCase().includes(query)
      );
    });
  }, [chats, searchQuery]);

  return (
    <aside
      className={[
        "flex w-full flex-col border-b border-border/80 bg-surface/80 px-6 pb-4 pt-6 backdrop-blur-xl transition-all duration-300 ease-in-out lg:sticky lg:top-0 lg:h-screen lg:self-start lg:border-r lg:border-b-0",
        collapsed ? "lg:w-[88px] lg:px-3" : "lg:w-80 lg:px-7",
      ].join(" ")}
    >
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        <div className="shrink-0">
          {collapsed ? (
            <button
              type="button"
              onClick={() => setCollapsed(false)}
              title="Expand sidebar"
              aria-label="Expand sidebar"
              className="mx-auto flex size-11 items-center justify-center rounded-2xl border border-primary/20 bg-primary/10 font-serif text-xl font-semibold text-primary transition hover:bg-primary/15"
            >
              T
            </button>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <SiteMark />
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => (searchOpen ? closeSearch() : setSearchOpen(true))}
                  aria-label="Search chats"
                  aria-pressed={searchOpen}
                  title="Search chats"
                  className={[
                    "flex size-8 shrink-0 items-center justify-center rounded-full transition-colors",
                    searchOpen
                      ? "bg-primary/12 text-primary"
                      : "text-muted hover:bg-surface-strong hover:text-foreground",
                  ].join(" ")}
                >
                  <SearchIcon className="size-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setCollapsed(true)}
                  aria-label="Collapse sidebar"
                  title="Collapse sidebar"
                  className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-surface-strong hover:text-foreground"
                >
                  <CollapseIcon className="size-4" />
                </button>
              </div>
            </div>
          )}
        </div>

        <div className={collapsed ? "mt-4 shrink-0" : "mt-7 shrink-0"}>
          <nav className="grid gap-1">
            <Link
              href="/study-partner"
              title="New chat"
              aria-label="New chat"
              className={[
                navLinkClassName,
                "text-muted hover:bg-surface-strong hover:text-foreground",
                collapsed ? "mx-auto size-10 justify-center" : "gap-3 px-3 py-2",
              ].join(" ")}
            >
              <PlusIcon className="size-[18px] shrink-0" />
              {!collapsed ? "New chat" : null}
            </Link>

            {navItems.map((item) => {
              const active =
                pathname === item.href || pathname.startsWith(`${item.href}/`);
              const Icon = item.icon;

              return (
                <Link
                  key={item.href}
                  href={item.href}
                  title={item.label}
                  aria-label={item.label}
                  className={[
                    navLinkClassName,
                    active
                      ? "bg-primary text-white shadow-lg shadow-primary/20"
                      : "text-muted hover:bg-surface-strong hover:text-foreground",
                    collapsed ? "mx-auto size-10 justify-center" : "gap-3 px-3 py-2",
                  ].join(" ")}
                >
                  <Icon className="size-[18px] shrink-0" />
                  {!collapsed ? item.label : null}
                </Link>
              );
            })}
          </nav>
        </div>

        {!collapsed ? (
          <div className="mt-7">
            {searchOpen ? (
              <div className="mb-3 flex items-center gap-2 rounded-xl border border-border/70 bg-background/60 px-3 py-2">
                <SearchIcon className="size-4 shrink-0 text-muted" />
                <input
                  ref={searchInputRef}
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="Search chats..."
                  aria-label="Search your chats"
                  className="w-full min-w-0 bg-transparent text-sm text-foreground outline-none placeholder:text-muted"
                />
                <button
                  type="button"
                  onClick={closeSearch}
                  aria-label="Close search"
                  className="flex size-5 shrink-0 items-center justify-center text-muted hover:text-foreground"
                >
                  <XIcon className="size-3.5" />
                </button>
              </div>
            ) : (
              <p className="px-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-muted">
                Your chats
              </p>
            )}

            <div className="mt-3">
              {filteredChats.length === 0 ? (
                <p className="px-2 py-3 text-sm leading-6 text-muted">
                  {chats.length === 0
                    ? "No conversations yet. Start a new chat to see it here."
                    : "No chats match your search."}
                </p>
              ) : (
                <div className="grid gap-1">
                  {filteredChats.map((chat) => (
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
        ) : null}
      </div>

      <div className="shrink-0 border-t border-border/70 pt-2">
        <UserProfileCard email={userEmail} collapsed={collapsed} />
      </div>
    </aside>
  );
}
