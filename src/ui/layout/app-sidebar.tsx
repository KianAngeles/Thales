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
import type { ReactNode, SVGProps } from "react";
import { researchChatHref } from "@/src/features/research/domain/chats";
import { SiteMark } from "@/src/ui/layout/site-mark";
import {
  onSidebarSearchRequest,
  sidebarFocus,
  sidebarHover,
  sidebarMenuItems,
  SidebarTooltip,
} from "@/src/ui/layout/sidebar-controls";
import { trackAction } from "@/src/ui/app/pending-actions";
import { UserProfileCard } from "@/src/ui/layout/user-profile-card";
import {
  deleteStudyPartnerSessionAction,
  renameStudyPartnerSessionAction,
  toggleStudyPartnerSessionPinAction,
} from "@/src/features/study-partner/actions/study-partner";
import type { StudyPartnerSessionSummary } from "@/src/features/study-partner/domain/types";
import { Menu, MenuItem } from "@/src/ui/menu";
import type { SidebarCounts } from "@/src/server/navigation/sidebar-counts";

function PlusIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

function HomeIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M4 10.5 12 4l8 6.5V19a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19v-8.5Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path d="M9.5 20.5v-6h5v6" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}

function LibraryIcon(props: SVGProps<SVGSVGElement>) {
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

function StudyIcon(props: SVGProps<SVGSVGElement>) {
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

type SidebarSection = {
  href: string;
  label: string;
  icon: (props: SVGProps<SVGSVGElement>) => ReactNode;
  /** Path prefixes that light this section up, old addresses included. */
  match: readonly string[];
};

// Graphite navigation: four sections. Chat is not one of them — it is reached
// from New chat and the Chats list below, which is the whole of its surface.
const sections: readonly SidebarSection[] = [
  { href: "/home", label: "Home", icon: HomeIcon, match: ["/home"] },
  // A document still lives at /documents/[id], so it counts as Library.
  { href: "/library", label: "Library", icon: LibraryIcon, match: ["/library", "/documents"] },
  // A deck, quiz or attempt still opens on /flashcards or /quizzes.
  { href: "/study", label: "Study", icon: StudyIcon, match: ["/study", "/flashcards", "/quizzes"] },
  { href: "/research", label: "Research", icon: ResearchIcon, match: ["/research"] },
];

function matchesSection(pathname: string, section: SidebarSection) {
  return section.match.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

const numberFormat = new Intl.NumberFormat("en-US");

/** Visible count beside a section, and the words a screen reader hears. */
function sectionMeta(section: SidebarSection, counts: SidebarCounts) {
  if (section.href === "/library" && counts.library > 0) {
    const n = numberFormat.format(counts.library);
    return { text: n, spoken: `${n} ${counts.library === 1 ? "document" : "documents"}` };
  }
  if (section.href === "/study" && counts.due > 0) {
    const n = numberFormat.format(counts.due);
    return { text: `${n} due`, spoken: `${n} ${counts.due === 1 ? "card" : "cards"} due` };
  }
  if (section.href === "/research" && counts.research > 0) {
    const n = numberFormat.format(counts.research);
    return { text: n, spoken: `${n} ${counts.research === 1 ? "project" : "projects"}` };
  }
  return null;
}

// Active is the active background and nothing else: no side bar, no tint.
const sidebarActive =
  "aria-[current=page]:bg-active aria-[current=page]:font-medium aria-[current=page]:text-foreground aria-[current=page]:hover:bg-active";
// 44px rows below lg, where this is a touch menu; the 32px rows of the
// design at desktop widths.
const navLinkClassName = `flex items-center rounded-row text-ui text-muted ${sidebarFocus} ${sidebarHover} ${sidebarActive}`;
const railControl = `flex size-9 shrink-0 items-center justify-center rounded-control text-muted ${sidebarFocus} ${sidebarHover}`;
// The right padding makes room for the "More actions" button. Where it only
// appears on hover or focus, the title may use that room until it does, so a
// 220px sidebar is not cutting titles 36px short of its edge. Touch screens
// show the button all the time and keep the room.
const chatRow = "min-h-11 rounded-row py-1.5 pl-2 pr-9 text-ui lg:min-h-8";
const chatLinkRoom =
  "[@media(hover:hover)]:pr-2 [@media(hover:hover)]:group-hover/chat:pr-9 [@media(hover:hover)]:group-focus-within/chat:pr-9";

function ProjectSubtitle({ title }: { title: string }) {
  // Atomic words let the one-line ellipsis omit an entire word at the edge.
  return (
    <span className="block truncate text-meta leading-4 text-faint" aria-hidden="true">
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
        `flex size-9 shrink-0 items-center justify-center rounded-row text-faint lg:size-7 ${sidebarFocus} ${sidebarHover}`,
        isOpen
          ? "bg-surface-2 text-foreground opacity-100"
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
  /** The numbers beside Library, Study and Research. */
  counts?: SidebarCounts;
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

const noCounts: SidebarCounts = { library: 0, due: 0, research: 0 };

function subscribeToNothing() {
  return () => {};
}

function isApplePlatform() {
  return /Mac|iPhone|iPad|iPod/.test(navigator.platform);
}

export function AppSidebar({
  chats,
  counts = noCounts,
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
  const searchButtonRef = useRef<HTMLButtonElement>(null);
  // The Search button is unmounted while the input stands in for it, so
  // handing focus back has to wait for the render that brings it back.
  const refocusSearchButton = useRef(false);
  // The collapse and expand buttons are different elements in different
  // places, so toggling would drop focus to <body> without handing it over.
  const railToggleRef = useRef<HTMLButtonElement>(null);
  const refocusRailToggle = useRef(false);
  // ⌘ on Apple keyboards, Ctrl everywhere else; the server renders ⌘.
  const apple = useSyncExternalStore(subscribeToNothing, isApplePlatform, () => true);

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
    if (refocusRailToggle.current) {
      refocusRailToggle.current = false;
      railToggleRef.current?.focus();
    }
  }, [collapsed]);

  function toggleRail(next: boolean) {
    refocusRailToggle.current = railToggleRef.current === document.activeElement;
    setDesktopCollapsed(next);
  }

  useEffect(() => {
    if (!searchOpen && refocusSearchButton.current) {
      refocusSearchButton.current = false;
      searchButtonRef.current?.focus();
    }
  }, [searchOpen]);

  function dismissSearch() {
    refocusSearchButton.current = true;
    closeSearch();
  }

  useEffect(() => {
    if (searchOpen) {
      searchInputRef.current?.focus();
    }
  }, [searchOpen]);

  function closeSearch() {
    setSearchOpen(false);
    setSearchQuery("");
  }

  /**
   * ⌘K / Ctrl+K and the Search button both land here. The search is the
   * sidebar's own chat filter, so a collapsed rail expands and a closed mobile
   * menu opens first — there has to be a Chats list on screen to filter.
   */
  const openSearch = useCallback(() => {
    if (isDesktop) {
      setDesktopCollapsed(false);
    } else {
      setMobileMenuPath(pathname);
    }
    setSearchOpen(true);
    // Already open: the effect below will not re-run, so focus it here.
    searchInputRef.current?.focus();
  }, [isDesktop, pathname]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (
        event.key.toLowerCase() === "k" &&
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        !event.shiftKey
      ) {
        event.preventDefault();
        openSearch();
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [openSearch]);

  useEffect(
    () =>
      onSidebarSearchRequest((query) => {
        openSearch();
        setSearchQuery(query);
      }),
    [openSearch],
  );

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
      const result = await trackAction(renameStudyPartnerSessionAction(chat.id, trimmed));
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
      const result = await trackAction(toggleStudyPartnerSessionPinAction(chat.id, nextPinned));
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
      const result = await trackAction(deleteStudyPartnerSessionAction(chat.id));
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

  const shortcut = apple ? "⌘K" : "Ctrl K";

  const searchControl = searchOpen ? (
    <div className="flex h-11 items-center gap-2 rounded-control border border-border-stronger bg-surface pl-2.5 transition-colors focus-within:border-faint lg:h-8">
      <SearchIcon className="size-3.5 shrink-0 text-faint" />
      <input
        ref={searchInputRef}
        value={searchQuery}
        onChange={(event) => setSearchQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            dismissSearch();
          }
        }}
        placeholder="Search chats"
        aria-label="Search your chats"
        className="h-full w-full min-w-0 bg-transparent text-ui text-foreground placeholder:text-faint focus:outline-none"
      />
      <button
        type="button"
        onClick={dismissSearch}
        aria-label="Close search"
        className={`flex size-9 shrink-0 items-center justify-center rounded-row text-faint lg:size-7 ${sidebarFocus} ${sidebarHover}`}
      >
        <XIcon className="size-3.5" />
      </button>
    </div>
  ) : (
    <button
      ref={searchButtonRef}
      type="button"
      onClick={openSearch}
      aria-keyshortcuts="Meta+K Control+K"
      className={`flex h-11 w-full items-center gap-2 rounded-control border border-border-strong bg-surface px-2.5 text-left text-ui text-faint hover:border-border-stronger hover:text-muted lg:h-8 ${sidebarFocus}`}
    >
      <SearchIcon className="size-3.5 shrink-0" />
      <span className="flex-1">Search</span>
      <kbd className="rounded-[4px] border border-border-strong px-1 font-mono text-label text-faint">
        {shortcut}
      </kbd>
    </button>
  );

  const railTop = (
    <div className="hidden flex-col items-center gap-1.5 lg:flex">
      <SidebarTooltip label="Expand sidebar" key="rail-toggle">
        <button
          type="button"
          ref={railToggleRef}
          onClick={() => toggleRail(false)}
          aria-label="Expand sidebar"
          className={railControl}
        >
          <CollapseIcon className="size-4 rotate-180" />
        </button>
      </SidebarTooltip>
      <SidebarTooltip label="New chat">
        <Link
          href="/study-partner"
          aria-label="New chat"
          className={`flex size-9 items-center justify-center rounded-control bg-primary text-on-primary hover:bg-primary-strong ${sidebarFocus}`}
        >
          <PlusIcon className="size-4" />
        </Link>
      </SidebarTooltip>
      <SidebarTooltip label={`Search (${shortcut})`}>
        <button
          type="button"
          onClick={openSearch}
          aria-label="Search chats"
          aria-keyshortcuts="Meta+K Control+K"
          className={railControl}
        >
          <SearchIcon className="size-4" />
        </button>
      </SidebarTooltip>
    </div>
  );

  const sidebarContent = (
    <div
      id={sidebarContentId}
      className={[
        "max-h-[75dvh] min-h-0 flex-col gap-[18px] overflow-y-auto border-t border-border px-2.5 py-3",
        "lg:flex lg:max-h-none lg:flex-1 lg:overflow-visible lg:border-t-0 lg:py-4",
        mobileMenuOpen ? "flex" : "hidden",
      ].join(" ")}
    >
      {collapsed ? (
        railTop
      ) : (
        <>
          <div className="hidden h-8 min-w-0 shrink-0 items-center justify-between gap-1 lg:flex">
            <SiteMark className={`min-w-0 rounded-row px-2 ${sidebarFocus}`} />
            <SidebarTooltip key="rail-toggle">
              <button
                type="button"
                ref={railToggleRef}
                onClick={() => toggleRail(true)}
                aria-label="Collapse sidebar"
                title="Collapse sidebar"
                className={`flex size-7 shrink-0 items-center justify-center rounded-row text-faint ${sidebarFocus} ${sidebarHover}`}
              >
                <CollapseIcon className="size-3.5" />
              </button>
            </SidebarTooltip>
          </div>

          <div className="flex shrink-0 flex-col gap-1.5">
            <Link
              href="/study-partner"
              onNavigate={closeMobileMenu}
              className={`flex h-11 items-center justify-center gap-1.5 rounded-control bg-primary text-ui font-medium text-on-primary hover:bg-primary-strong lg:h-8 ${sidebarFocus}`}
            >
              <PlusIcon className="size-3.5" strokeWidth={2.2} />
              New chat
            </Link>
            {searchControl}
          </div>
        </>
      )}

      <nav
        aria-label="Workspace"
        className={`flex shrink-0 flex-col gap-px ${collapsed ? "items-center gap-1" : ""}`}
      >
        {sections.map((section) => {
          const active = matchesSection(pathname, section);
          const meta = sectionMeta(section, counts);
          const Icon = section.icon;
          const name = meta ? `${section.label}, ${meta.spoken}` : section.label;

          return (
            <SidebarTooltip key={section.href} label={collapsed ? section.label : undefined}>
              <Link
                href={section.href}
                onNavigate={closeMobileMenu}
                aria-label={name}
                aria-current={active ? "page" : undefined}
                className={`${navLinkClassName} ${collapsed ? "size-9 justify-center" : "min-h-11 w-full justify-between gap-2 px-2 py-1.5 lg:min-h-8"}`}
              >
                {collapsed ? (
                  <Icon className="size-[18px] shrink-0" />
                ) : (
                  <>
                    <span>{section.label}</span>
                    {meta ? (
                      <span aria-hidden="true" className="font-mono text-label font-normal text-faint">
                        {meta.text}
                      </span>
                    ) : null}
                  </>
                )}
              </Link>
            </SidebarTooltip>
          );
        })}
      </nav>

      {!collapsed ? (
        <section aria-labelledby={`${sidebarContentId}-chats`} className="flex min-h-0 flex-col lg:flex-1">
          <h2 id={`${sidebarContentId}-chats`} className="px-2 pb-1.5 text-label font-medium text-faint">
            Chats
          </h2>

          <div className="study-partner-scrollbar -mx-1 min-h-0 px-1 lg:flex-1 lg:overflow-y-auto lg:overflow-x-hidden">
            {filteredChats.length === 0 ? (
              <p className="px-2 py-1.5 text-meta leading-5 text-faint">
                {chats.length === 0
                  ? "No conversations yet. Start a new chat to see it here."
                  : "No chats match your search."}
              </p>
            ) : (
              <div className="flex flex-col gap-px">
                {filteredChats.map((chat) => {
                  const isRenaming = renamingId === chat.id;
                  const isMenuOpen = openMenuId === chat.id;
                  const researchProject = chat.mode === "RESEARCH" ? chat.researchProject : null;
                  const label = researchProject ? chat.title + " · " + researchProject.title : chat.title;
                  const current = researchProject
                    ? pathname === "/research/" + encodeURIComponent(researchProject.id) && params.get("chat") === chat.id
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
                          className={`${chatRow} ${sidebarFocus} w-full border border-border-stronger bg-surface text-foreground`}
                        />
                      ) : (
                        <>
                          <Link
                            href={researchProject ? researchChatHref(researchProject.id, chat.id) : `/study-partner?session=${chat.id}`}
                            onNavigate={closeMobileMenu}
                            className={`${chatRow} ${isMenuOpen ? "" : chatLinkRoom} ${sidebarActive} ${sidebarFocus} ${sidebarHover} flex min-w-0 items-center gap-2 text-muted`}
                            title={label}
                            aria-label={label}
                            aria-current={current ? "page" : undefined}
                          >
                            {researchProject && (
                              <span data-project-marker aria-hidden="true" className="mt-[7px] size-1.5 shrink-0 self-start rounded-full bg-faint" />
                            )}
                            <span className="min-w-0 flex-1">
                              <span className="flex min-w-0 items-center gap-1.5 leading-5">
                                {chat.pinned && <PinIcon className="size-3 shrink-0 text-faint" />}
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
        </section>
      ) : (
        <div className="hidden flex-1 lg:block" />
      )}

      <div
        className={[
          "shrink-0 border-t border-border pt-2.5",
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
      aria-label="Main"
      className={[
        "flex w-full flex-col border-b border-border bg-sidebar lg:sticky lg:top-0 lg:h-screen lg:self-start lg:border-r lg:border-b-0 lg:transition-[width] motion-reduce:transition-none!",
        collapsed ? "lg:w-[60px]" : "lg:w-[220px]",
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
      <div className="flex items-center justify-between gap-3 px-2.5 py-2 lg:hidden">
        <SiteMark className={`rounded-row px-2 ${sidebarFocus}`} />
        <button
          ref={mobileMenuButton}
          type="button"
          aria-expanded={mobileMenuOpen}
          aria-controls={sidebarContentId}
          onClick={() => {
            if (mobileMenuOpen) closeMobileMenu();
            else setMobileMenuPath(pathname);
          }}
          className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-control px-3 text-ui font-medium text-foreground ${sidebarFocus} ${sidebarHover}`}
        >
          {mobileMenuOpen ? <XIcon className="size-4" /> : <MenuIcon className="size-4" />}
          Menu
        </button>
      </div>
      {sidebarContent}
    </aside>
  );
}
