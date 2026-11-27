"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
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
import { sidebarFocus, sidebarHover, sidebarMenuItems, SidebarTooltip } from "@/src/ui/layout/sidebar-controls";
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
  { href: "/study-partner", label: "New chat", icon: PlusIcon },
  { href: "/dashboard", label: "Dashboard", icon: DashboardIcon },
  { href: "/documents", label: "Documents", icon: DocumentsIcon },
  { href: "/flashcards", label: "Flashcards", icon: FlashcardsIcon },
  { href: "/quizzes", label: "Quizzes", icon: QuizzesIcon },
  // Last rather than folded in among the study surfaces: Research is its own
  // long-running workspace, and the four above it are the daily loop.
  { href: "/research", label: "Research", icon: ResearchIcon },
];

const sidebarActive =
  "relative aria-[current=page]:bg-primary/10 aria-[current=page]:text-primary aria-[current=page]:hover:bg-primary/15 " +
  "aria-[current=page]:before:pointer-events-none aria-[current=page]:before:absolute aria-[current=page]:before:inset-y-2 " +
  "aria-[current=page]:before:left-0 aria-[current=page]:before:w-0.5 aria-[current=page]:before:rounded-r-full aria-[current=page]:before:bg-primary";
const navLinkClassName = `flex items-center rounded-xl text-sm font-semibold text-muted ${sidebarFocus} ${sidebarHover} ${sidebarActive}`;
const iconControl = `flex size-11 shrink-0 items-center justify-center rounded-xl text-muted ${sidebarFocus} ${sidebarHover}`;
const chatRow = "h-12 rounded-xl pl-3 pr-14 text-sm";
const sidebarSiteMark = `min-w-0 whitespace-nowrap rounded-xl pr-1 [&>span:first-child]:shrink-0 ${sidebarFocus}`;

function ProjectSubtitle({ title }: { title: string }) {
  // Atomic words let the one-line ellipsis omit an entire word at the edge.
  return (
    <span className="block truncate text-xs leading-4 text-muted" aria-hidden="true">
      {title.trim().split(/\s+/u).map((word, index) => (
        <span key={index}>
          {index > 0 ? " " : null}<span className="inline-block align-top">{word}</span>
        </span>
      ))}
    </span>
  );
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
        iconControl,
        isOpen
          ? "bg-surface-strong text-foreground opacity-100"
          : "opacity-0 focus-visible:opacity-100 group-hover/chat:opacity-100 group-focus-within/chat:opacity-100 [@media(hover:none)]:opacity-100",
      ].join(" ")}
      panelClassName={"w-40 " + sidebarMenuItems}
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
  const params = useSearchParams();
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
        iconControl,
        "lg:size-9",
        searchOpen ? "bg-primary/10 text-primary" : "",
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
        <div className="px-3 pb-3 sm:px-4">
          <div className={`hidden min-w-0 shrink-0 items-center gap-1 lg:flex ${collapsed ? "justify-center" : ""}`}>
            {!collapsed && (
              <>
                <SiteMark className={`mr-auto ${sidebarSiteMark}`} />
                {searchButton}
              </>
            )}
            <SidebarTooltip label={collapsed ? "Expand sidebar" : undefined} key="rail-toggle">
              <button
                type="button"
                onClick={() => setDesktopCollapsed((current) => !current)}
                aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                title={collapsed ? undefined : "Collapse sidebar"}
                className={`${iconControl} ${collapsed ? "bg-primary/10 text-primary" : "lg:size-9"}`}
              >
                <CollapseIcon className={`size-4 ${collapsed ? "rotate-180" : ""}`} />
              </button>
            </SidebarTooltip>
          </div>

          <div className="mt-3 shrink-0 lg:mt-4">
            <nav aria-label="Workspace" className={`grid gap-1 ${collapsed ? "justify-items-center" : ""}`}>
              {navItems.map((item) => {
                const active = item.href === "/study-partner"
                  ? pathname === item.href && !params.has("session")
                  : pathname === item.href || pathname.startsWith(`${item.href}/`);
                const Icon = item.icon;

                return (
                  <SidebarTooltip key={item.href} label={collapsed ? item.label : undefined}>
                    <Link
                      href={item.href}
                      onNavigate={closeMobileMenu}
                      aria-label={item.label}
                      aria-current={active ? "page" : undefined}
                      className={`${navLinkClassName} ${collapsed ? "size-11 justify-center" : "min-h-11 w-full gap-3 px-3"}`}
                    >
                      <Icon className="size-[18px] shrink-0" />
                      {!collapsed ? item.label : null}
                    </Link>
                  </SidebarTooltip>
                );
              })}
            </nav>
          </div>

          {!collapsed ? (
            <div className="mt-4">
              {searchOpen ? (
                <div className="flex min-h-11 items-center gap-2 rounded-xl border border-border bg-background/60 pl-3 focus-within:border-primary">
                  <SearchIcon className="size-4 shrink-0 text-muted" />
                  <input
                    ref={searchInputRef}
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                    placeholder="Search chats..."
                    aria-label="Search your chats"
                    className={`min-h-11 w-full min-w-0 rounded-lg bg-transparent px-1 text-sm text-foreground placeholder:text-muted ${sidebarFocus}`}
                  />
                  <button
                    type="button"
                    onClick={closeSearch}
                    aria-label="Close search"
                    className={iconControl}
                  >
                    <XIcon className="size-3.5" />
                  </button>
                </div>
              ) : (
                <div className="flex min-h-8 items-center justify-between px-3">
                  <p className="text-[11px] leading-4 font-semibold tracking-[0.09em] text-muted uppercase">
                    Your chats
                  </p>
                  <div className="-mr-3 lg:hidden">{searchButton}</div>
                </div>
              )}

              <div className="mt-1">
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
                      const label = researchProject ? chat.title + " · " + researchProject.title : chat.title;
                      const current = researchProject
                        ? pathname === "/research/" + encodeURIComponent(researchProject.id) && !params.has("tab") && params.get("chat") === chat.id
                        : pathname === "/study-partner" && params.get("session") === chat.id;

                      return (
                        <div key={chat.id} className="group/chat relative min-w-0">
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
                              className={`${chatRow} ${sidebarFocus} w-full border border-primary/40 bg-background/80`}
                            />
                          ) : (
                            <>
                              <Link
                                href={researchProject ? researchChatHref(researchProject.id, chat.id) : `/study-partner?session=${chat.id}`}
                                onNavigate={closeMobileMenu}
                                className={`${chatRow} ${sidebarActive} ${sidebarFocus} ${sidebarHover} flex min-w-0 items-center gap-2 text-foreground`}
                                title={label}
                                aria-label={label}
                                aria-current={current ? "page" : undefined}
                              >
                                {researchProject && (
                                  <span data-project-marker aria-hidden="true" className="mt-[15px] size-1.5 shrink-0 self-start rounded-full bg-primary" />
                                )}
                                <span className="min-w-0 flex-1">
                                  <span className="flex min-w-0 items-center gap-1.5 leading-5">
                                    {chat.pinned && <PinIcon className="size-3 shrink-0 text-primary" />}
                                    <span className="min-w-0 truncate">
                                      {typingChatId === chat.id
                                        ? <TypewriterTitle text={chat.title} onDone={stopTypingTitle} />
                                        : chat.title}
                                    </span>
                                  </span>
                                  {researchProject && <ProjectSubtitle title={researchProject.title} />}
                                </span>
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
          "shrink-0 border-t border-border px-3 pt-3 sm:px-4",
          collapsed ? "flex justify-center" : "",
        ].join(" ")}
      >
        <SidebarTooltip label={collapsed ? (userEmail ? "Manage account" : "Sign in") : undefined}>
          <UserProfileCard email={userEmail} displayName={userDisplayName} collapsed={collapsed} />
        </SidebarTooltip>
      </div>
    </div>
  );

  return (
    <aside
      className={[
        "flex w-full flex-col border-b border-border bg-surface lg:sticky lg:top-0 lg:h-screen lg:self-start lg:border-r lg:border-b-0 lg:py-4 lg:transition-[width] motion-reduce:transition-none!",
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
      <div className="flex items-center justify-between gap-3 px-3 py-2 sm:px-4 lg:hidden">
        <SiteMark className={sidebarSiteMark} />
        <button
          ref={mobileMenuButton}
          type="button"
          aria-expanded={mobileMenuOpen}
          aria-controls={sidebarContentId}
          onClick={() => {
            if (mobileMenuOpen) closeMobileMenu();
            else setMobileMenuPath(pathname);
          }}
          className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl px-3 text-sm font-semibold text-foreground ${sidebarFocus} ${sidebarHover}`}
        >
          {mobileMenuOpen ? <XIcon className="size-5" /> : <MenuIcon className="size-5" />}
          Menu
        </button>
      </div>
      {sidebarContent}
    </aside>
  );
}
