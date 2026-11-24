"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
} from "react";
import type { SVGProps } from "react";
import { researchChatHref } from "@/src/features/research/domain/chats";
import { SiteMark } from "@/src/ui/layout/site-mark";
import { UserProfileCard } from "@/src/ui/layout/user-profile-card";
import {
  deleteStudyPartnerSessionAction,
  renameStudyPartnerSessionAction,
  toggleStudyPartnerSessionPinAction,
} from "@/src/features/study-partner/actions/study-partner";
import type { StudyPartnerSessionSummary } from "@/src/features/study-partner/domain/types";
import { Menu, MenuItem } from "@/src/ui/menu";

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

function ResearchIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <circle cx="11" cy="11" r="6.5" stroke="currentColor" strokeWidth="1.5" />
      <path d="M15.75 15.75 20 20" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M8.75 11h4.5M11 8.75v4.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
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

function MenuIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path d="M4 6h16M4 12h16M4 18h16" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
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

function EllipsisIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" {...props}>
      <circle cx="5" cy="12" r="1.75" />
      <circle cx="12" cy="12" r="1.75" />
      <circle cx="19" cy="12" r="1.75" />
    </svg>
  );
}

function PinIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M17.25 9.75c0 5.25-5.25 9.75-5.25 9.75s-5.25-4.5-5.25-9.75a5.25 5.25 0 1 1 10.5 0Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="9.75" r="2" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

function PencilIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M15.5 4.5l4 4L9 19H5v-4L15.5 4.5Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path d="M13.5 6.5l4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

function TrashIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M5 7h14M9.5 7V5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v2M6.5 7l.7 12a1.5 1.5 0 0 0 1.5 1.4h6.6a1.5 1.5 0 0 0 1.5-1.4l.7-12"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M10 11v6M14 11v6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

const navItems = [
  { href: "/dashboard", label: "Dashboard", icon: DashboardIcon },
  { href: "/documents", label: "Documents", icon: DocumentsIcon },
  { href: "/flashcards", label: "Flashcards", icon: FlashcardsIcon },
  { href: "/quizzes", label: "Quizzes", icon: QuizzesIcon },
  // Last rather than folded in among the study surfaces: Research is its own
  // long-running workspace, and the four above it are the daily loop.
  { href: "/research", label: "Research", icon: ResearchIcon },
];

const navLinkClassName =
  "flex items-center rounded-xl text-sm font-semibold transition-colors";

const CHAT_TITLE_MAX_LENGTH = 30;

function truncateChatTitle(title: string, maxLength = CHAT_TITLE_MAX_LENGTH) {
  if (title.length <= maxLength) {
    return title;
  }

  return `${title.slice(0, maxLength)}...`;
}

const TITLE_TYPING_INTERVAL_MS = 32;

/**
 * Types a freshly-named conversation into the list one character at a time.
 * Only used for chats that show up after mount, so an ordinary page load
 * never animates the whole sidebar.
 */
function TypewriterTitle({
  text,
  onDone,
}: {
  text: string;
  onDone: () => void;
}) {
  const [visibleCount, setVisibleCount] = useState(0);

  // Restart from the first character if the title changes mid-animation,
  // adjusting state during render rather than in an effect (React's
  // recommended pattern, matching the prevChats reset below).
  const [prevText, setPrevText] = useState(text);

  if (text !== prevText) {
    setPrevText(text);
    setVisibleCount(0);
  }

  useEffect(() => {
    const interval = setInterval(
      () => setVisibleCount((count) => count + 1),
      TITLE_TYPING_INTERVAL_MS,
    );

    return () => clearInterval(interval);
  }, [text]);

  useEffect(() => {
    if (visibleCount >= text.length) {
      onDone();
    }
  }, [visibleCount, text.length, onDone]);

  return (
    <>
      <span aria-hidden="true">{text.slice(0, visibleCount)}</span>
      <span className="sr-only">{text}</span>
    </>
  );
}

type ChatActionsMenuProps = {
  chatTitle: string;
  pinned: boolean;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  onTogglePin: () => void;
  onRename: () => void;
  onDelete: () => void;
};

function ChatActionsMenu({
  chatTitle,
  pinned,
  isOpen,
  onOpenChange,
  onTogglePin,
  onRename,
  onDelete,
}: ChatActionsMenuProps) {
  return (
    <Menu
      triggerLabel={`More actions for ${chatTitle}`}
      wrapperClassName="absolute right-1 top-1/2 -translate-y-1/2"
      triggerClassName={[
        "flex size-7 items-center justify-center rounded-full text-muted transition-colors hover:bg-surface-strong hover:text-foreground",
        isOpen
          ? "bg-surface-strong text-foreground opacity-100"
          : "opacity-0 focus-visible:opacity-100 group-hover/chat:opacity-100 [@media(hover:none)]:opacity-100",
      ].join(" ")}
      panelClassName="w-40"
      open={isOpen}
      onOpenChange={onOpenChange}
      portal
      trigger={
        <EllipsisIcon className="size-4" />
      }
    >
      <MenuItem onSelect={onTogglePin}>
        <PinIcon className="size-4 shrink-0" />
        {pinned ? "Unpin" : "Pin"}
      </MenuItem>
      <MenuItem onSelect={onRename}>
        <PencilIcon className="size-4 shrink-0" />
        Rename
      </MenuItem>
      <MenuItem tone="danger" onSelect={onDelete}>
        <TrashIcon className="size-4 shrink-0" />
        Delete
      </MenuItem>
    </Menu>
  );
}

type AppSidebarProps = {
  chats: StudyPartnerSessionSummary[];
  /** Null when signed out — the shell still renders, read-only. */
  userEmail: string | null;
  /** Null when signed out, and also when the user has not chosen one. */
  userDisplayName: string | null;
};

// Tailwind's lg breakpoint is where the app shell switches to a side rail.
const desktopSidebarQuery = "(min-width: 64rem)";

function subscribeToDesktopSidebar(onChange: () => void) {
  const media = window.matchMedia?.(desktopSidebarQuery);
  media?.addEventListener("change", onChange);
  return () => media?.removeEventListener("change", onChange);
}

function isDesktopSidebar() {
  return window.matchMedia?.(desktopSidebarQuery).matches ?? false;
}

function desktopSidebarOnServer() {
  return false;
}

export function AppSidebar({
  chats,
  userEmail,
  userDisplayName,
}: AppSidebarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [desktopCollapsed, setDesktopCollapsed] = useState(false);
  const isDesktop = useSyncExternalStore(
    subscribeToDesktopSidebar,
    isDesktopSidebar,
    desktopSidebarOnServer,
  );
  const collapsed = isDesktop && desktopCollapsed;
  const [mobileMenuPath, setMobileMenuPath] = useState<string | null>(null);
  const mobileMenuOpen = mobileMenuPath === pathname;
  const mobileMenuButton = useRef<HTMLButtonElement>(null);
  const sidebarContentId = useId();

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [titleOverrides, setTitleOverrides] = useState<Record<string, string>>({});
  const [pinnedOverrides, setPinnedOverrides] = useState<Record<string, boolean>>({});
  const [deletedIds, setDeletedIds] = useState<Set<string>>(new Set());
  const [, startTransition] = useTransition();

  // The layout stays mounted across navigation, including browser Back.
  if (mobileMenuPath !== null && mobileMenuPath !== pathname) {
    setMobileMenuPath(null);
    setSearchOpen(false);
    setSearchQuery("");
    setOpenMenuId(null);
  }

  // Server data just refreshed — drop optimistic overrides in favor of it.
  // (Adjusting state during render, not an effect, per React's guidance for
  // resetting state when a prop identity changes.)
  const [prevChats, setPrevChats] = useState(chats);
  if (chats !== prevChats) {
    setPrevChats(chats);
    setTitleOverrides({});
    setPinnedOverrides({});
    setDeletedIds(new Set());
  }

  // Ids present the last time the list changed. Seeded on mount so the
  // conversations already on screen are never treated as newly created.
  const knownChatIdsRef = useRef<Set<string> | null>(null);
  const [typingChatId, setTypingChatId] = useState<string | null>(null);

  useEffect(() => {
    const currentIds = new Set(chats.map((chat) => chat.id));

    if (knownChatIdsRef.current === null) {
      knownChatIdsRef.current = currentIds;
      return;
    }

    const known = knownChatIdsRef.current;
    const appeared = chats.filter((chat) => !known.has(chat.id));
    knownChatIdsRef.current = currentIds;

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    // Only the single conversation the user just started should animate;
    // a batch appearing at once means something else refreshed the list.
    if (appeared.length === 1 && !prefersReducedMotion) {
      setTypingChatId(appeared[0]!.id);
    }
  }, [chats]);

  const stopTypingTitle = useCallback(() => setTypingChatId(null), []);

  useEffect(() => {
    if (searchOpen) {
      searchInputRef.current?.focus();
    }
  }, [searchOpen]);

  function closeSearch() {
    setSearchOpen(false);
    setSearchQuery("");
  }

  function closeMobileMenu() {
    if (isDesktop || !mobileMenuOpen) return;

    setMobileMenuPath(null);
    setOpenMenuId(null);
    closeSearch();
  }

  function startRename(chat: StudyPartnerSessionSummary, currentTitle: string) {
    setOpenMenuId(null);
    setRenamingId(chat.id);
    setRenameValue(currentTitle);
  }

  function cancelRename() {
    setRenamingId(null);
    setRenameValue("");
  }

  function commitRename(chat: StudyPartnerSessionSummary, currentTitle: string) {
    const trimmed = renameValue.trim();
    setRenamingId(null);

    if (!trimmed || trimmed === currentTitle) {
      return;
    }

    setTitleOverrides((prev) => ({ ...prev, [chat.id]: trimmed }));

    startTransition(async () => {
      const result = await renameStudyPartnerSessionAction(chat.id, trimmed);
      if (!result.success) {
        setTitleOverrides((prev) => {
          const next = { ...prev };
          delete next[chat.id];
          return next;
        });
        return;
      }
      router.refresh();
    });
  }

  function handleTogglePin(chat: StudyPartnerSessionSummary, nextPinned: boolean) {
    setOpenMenuId(null);
    setPinnedOverrides((prev) => ({ ...prev, [chat.id]: nextPinned }));

    startTransition(async () => {
      const result = await toggleStudyPartnerSessionPinAction(chat.id, nextPinned);
      if (!result.success) {
        setPinnedOverrides((prev) => {
          const next = { ...prev };
          delete next[chat.id];
          return next;
        });
        return;
      }
      router.refresh();
    });
  }

  function handleDelete(chat: StudyPartnerSessionSummary, currentTitle: string) {
    setOpenMenuId(null);

    const confirmed = window.confirm(`Delete "${currentTitle}"? This can't be undone.`);
    if (!confirmed) {
      return;
    }

    const researchProject = chat.mode === "RESEARCH" ? chat.researchProject : null;
    const selectedChat = new URLSearchParams(window.location.search).get(researchProject ? "chat" : "session");
    const wasActive = selectedChat === chat.id;

    setDeletedIds((prev) => new Set(prev).add(chat.id));

    startTransition(async () => {
      const result = await deleteStudyPartnerSessionAction(chat.id);
      if (!result.success) {
        setDeletedIds((prev) => {
          const next = new Set(prev);
          next.delete(chat.id);
          return next;
        });
        return;
      }

      if (wasActive) {
        router.replace(researchProject ? researchChatHref(researchProject.id) : "/study-partner");
      } else {
        router.refresh();
      }
    });
  }

  const effectiveChats = useMemo(() => {
    return chats
      .filter((chat) => !deletedIds.has(chat.id))
      .map((chat) => ({
        ...chat,
        title: titleOverrides[chat.id] ?? chat.title,
        pinned: pinnedOverrides[chat.id] ?? chat.pinned,
      }))
      .sort((a, b) => Number(b.pinned) - Number(a.pinned));
  }, [chats, deletedIds, titleOverrides, pinnedOverrides]);

  const filteredChats = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    if (!query) {
      return effectiveChats;
    }

    return effectiveChats.filter((chat) => {
      const latestMessage = chat.messages?.[0]?.content ?? "";
      return (
        chat.title.toLowerCase().includes(query) ||
        (chat.researchProject?.title.toLowerCase().includes(query) ?? false) ||
        latestMessage.toLowerCase().includes(query)
      );
    });
  }, [effectiveChats, searchQuery]);

  const searchButton = (
    <button
      type="button"
      onClick={() => (searchOpen ? closeSearch() : setSearchOpen(true))}
      aria-label="Search chats"
      aria-pressed={searchOpen}
      title="Search chats"
      className={[
        "flex size-11 shrink-0 items-center justify-center rounded-full transition-colors lg:size-8",
        searchOpen
          ? "bg-primary/12 text-primary"
          : "text-muted hover:bg-surface-strong hover:text-foreground",
      ].join(" ")}
    >
      <SearchIcon className="size-4" />
    </button>
  );

  const sidebarContent = (
    <div
      id={sidebarContentId}
      className={`max-h-[70dvh] min-h-0 flex-col border-t border-border/70 pb-2 lg:flex lg:max-h-none lg:flex-1 lg:border-t-0 lg:pb-0 ${mobileMenuOpen ? "flex" : "hidden"}`}
    >
      <div className="study-partner-scrollbar min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        <div className={collapsed ? "px-3" : "px-4 sm:px-6 lg:px-7"}>
          <div className="hidden shrink-0 lg:block">
            {collapsed ? (
              <button
                type="button"
                onClick={() => setDesktopCollapsed(false)}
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
                  {searchButton}
                  <button
                    type="button"
                    onClick={() => setDesktopCollapsed(true)}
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

          <div className={collapsed ? "mt-4 shrink-0" : "mt-2 shrink-0 lg:mt-7"}>
            <nav aria-label="Workspace" className="grid gap-1">
              <Link
                href="/study-partner"
                onNavigate={closeMobileMenu}
                title="New chat"
                aria-label="New chat"
                className={[
                  navLinkClassName,
                  "text-muted hover:bg-surface-strong hover:text-foreground",
                  collapsed ? "mx-auto size-10 justify-center" : "min-h-11 gap-3 px-3 py-2 lg:min-h-0",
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
                    onNavigate={closeMobileMenu}
                    title={item.label}
                    aria-label={item.label}
                    aria-current={active ? "page" : undefined}
                    className={[
                      navLinkClassName,
                      active
                        ? "bg-primary text-white shadow-lg shadow-primary/20"
                        : "text-muted hover:bg-surface-strong hover:text-foreground",
                      collapsed ? "mx-auto size-10 justify-center" : "min-h-11 gap-3 px-3 py-2 lg:min-h-0",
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
            <div className="mt-4 lg:mt-7">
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
                  <div className="flex items-center justify-between">
                    <p className="px-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-muted">
                      Your chats
                    </p>
                    <div className="lg:hidden">{searchButton}</div>
                  </div>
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
                    {filteredChats.map((chat) => {
                      const isRenaming = renamingId === chat.id;
                      const isMenuOpen = openMenuId === chat.id;
                      const researchProject = chat.mode === "RESEARCH" ? chat.researchProject : null;

                      return (
                        <div key={chat.id} className="group/chat relative">
                          {isRenaming ? (
                            <input
                              autoFocus
                              value={renameValue}
                              onChange={(event) => setRenameValue(event.target.value)}
                              onBlur={() => commitRename(chat, chat.title)}
                              onKeyDown={(event) => {
                                if (event.key === "Enter") {
                                  event.preventDefault();
                                  commitRename(chat, chat.title);
                                }
                                if (event.key === "Escape") {
                                  event.preventDefault();
                                  cancelRename();
                                }
                              }}
                              aria-label="Conversation title"
                              className="w-full rounded-xl border border-primary/40 bg-background/80 px-3 py-2.5 text-sm text-foreground outline-none"
                            />
                          ) : (
                            <>
                              <Link
                                href={researchProject ? researchChatHref(researchProject.id, chat.id) : `/study-partner?session=${chat.id}`}
                                onNavigate={closeMobileMenu}
                                className="block truncate rounded-xl py-2.5 pl-3 pr-9 text-sm text-foreground/90 hover:bg-surface-strong hover:text-foreground"
                                title={chat.title}
                                aria-label={researchProject ? chat.title + " · " + researchProject.title : undefined}
                              >
                                {chat.pinned ? (
                                  <PinIcon className="mr-1.5 inline size-3 shrink-0 -translate-y-px text-primary" />
                                ) : null}
                                {typingChatId === chat.id ? (
                                  <TypewriterTitle
                                    text={truncateChatTitle(chat.title)}
                                    onDone={stopTypingTitle}
                                  />
                                ) : (
                                  truncateChatTitle(chat.title)
                                )}
                                {researchProject ? (
                                  <span className="block truncate text-xs text-muted">{researchProject.title}</span>
                                ) : null}
                              </Link>

                              <ChatActionsMenu
                                chatTitle={chat.title}
                                pinned={chat.pinned}
                                isOpen={isMenuOpen}
                                onOpenChange={(open) =>
                                  setOpenMenuId(open ? chat.id : null)
                                }
                                onTogglePin={() => handleTogglePin(chat, !chat.pinned)}
                                onRename={() => startRename(chat, chat.title)}
                                onDelete={() => handleDelete(chat, chat.title)}
                              />
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          ) : null}
        </div>
      </div>

      <div
        className={[
          "shrink-0 border-t border-border/70 pt-2",
          collapsed ? "px-3" : "px-4 sm:px-6 lg:px-7",
        ].join(" ")}
      >
        <UserProfileCard
          email={userEmail}
          displayName={userDisplayName}
          collapsed={collapsed}
        />
      </div>
    </div>
  );

  return (
    <aside
      className={[
        "flex w-full flex-col border-b border-border/80 bg-surface lg:sticky lg:top-0 lg:h-screen lg:self-start lg:border-r lg:border-b-0 lg:bg-surface/80 lg:pb-4 lg:pt-6 lg:backdrop-blur-xl lg:transition-[width] motion-reduce:transition-none",
        collapsed ? "lg:w-[88px]" : "lg:w-72",
      ].join(" ")}
      onKeyDown={(event) => {
        if (
          event.key === "Escape" &&
          !isDesktop &&
          mobileMenuOpen &&
          !event.defaultPrevented &&
          !(event.target instanceof Element && event.target.closest("[data-menu-panel]"))
        ) {
          event.preventDefault();
          closeMobileMenu();
          mobileMenuButton.current?.focus();
        }
      }}
    >
      <div className="flex items-center justify-between gap-3 px-4 py-2 sm:px-6 lg:hidden">
        <SiteMark />
        <button
          ref={mobileMenuButton}
          type="button"
          aria-expanded={mobileMenuOpen}
          aria-controls={sidebarContentId}
          onClick={() => {
            if (mobileMenuOpen) closeMobileMenu();
            else setMobileMenuPath(pathname);
          }}
          className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl px-3 text-sm font-semibold text-foreground hover:bg-surface-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          {mobileMenuOpen ? <XIcon className="size-5" /> : <MenuIcon className="size-5" />}
          Menu
        </button>
      </div>
      {sidebarContent}
    </aside>
  );
}
