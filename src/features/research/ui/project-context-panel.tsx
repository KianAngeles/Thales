"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  createContext, Fragment, useCallback, useContext, useEffect, useId, useRef, useState, useSyncExternalStore,
  type KeyboardEvent, type ReactNode,
} from "react";
import { AccessBadge, UnverifiedMetadataBadge } from "@/src/features/research/ui/access-badge";
import { PANEL_TABS, readPanelSearch, type PanelTab } from "@/src/features/research/domain/panel-param";
import { SourceOrderControls } from "@/src/features/research/ui/source-order-controls";
import {
  CHAT_MIN, PANEL_DEFAULT, PANEL_MIN, canDock, clampPanelWidth, readStoredWidth,
} from "@/src/features/research/domain/panel-width";
import { PanelResizer } from "@/src/features/research/ui/panel-resizer";
import { OpenPartProvider, useOpenPart } from "@/src/features/research/ui/open-part-context";
import {
  cardStatus, sourceByline, SourceStateBadge, SOURCE_STATE_LABEL, type SourceRowData,
} from "@/src/features/research/ui/source-row-presentation";
import { Button, buttonVariants } from "@/src/ui/button";
import { Dialog } from "@/src/ui/dialog";

// One panel beside the chat (research piece 3): the six phases, then a
// divider, then the project's outputs, citations and details.
const TAB_LABELS: Record<PanelTab, string> = {
  question: "Question", sources: "Sources", synthesis: "Synthesis", outline: "Outline", draft: "Draft",
  review: "Review", outputs: "Outputs", citations: "Citations", project: "Project",
};
const tabs = PANEL_TABS.map((id) => ({ id, label: TAB_LABELS[id] }));
const DIVIDER_BEFORE: PanelTab = "outputs";

type ContextTab = PanelTab;
type Preference = { open: boolean; tab: ContextTab };
type CitationSelection = { count: number; trigger: HTMLButtonElement };

export type ProjectContextData = {
  userId: string;
  projectId: string;
  archived: boolean;
  sources: (SourceRowData & { hasCard: boolean })[];
  sourceDetail: { id: string; content: ReactNode } | null;
  /** The Sources phase's tools (launch note, upload, Find papers), above the list. */
  sourceTools?: ReactNode;
  /** Project notes, below the list. */
  sourceNotes?: ReactNode;
  content: Record<Exclude<ContextTab, "sources">, ReactNode>;
};

function parseTab(value: unknown) {
  return PANEL_TABS.find((id) => id === value) ?? null;
}

function readPreferenceValue(key: string) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function readPreference(raw: string | null): Preference | null {
  try {
    const value = JSON.parse(raw ?? "null");
    const tab = parseTab(value?.tab);
    return tab && typeof value.open === "boolean" ? { open: value.open, tab } : null;
  } catch {
    return null;
  }
}

function saveWidth(key: string, width: number) {
  try {
    window.localStorage.setItem(key, String(width));
    window.dispatchEvent(new Event("research-context-preference"));
  } catch {
    // The session keeps the width in memory when storage is blocked.
  }
}

function savePreference(key: string, value: Preference) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    window.dispatchEvent(new Event("research-context-preference"));
    return true;
  } catch {
    // In-memory controls continue working if storage is blocked.
    return false;
  }
}

const emptyPreference = () => null;
const noSubscription = () => () => {};

function subscribePreferences(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener("research-context-preference", onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener("research-context-preference", onChange);
  };
}

type ContextControls = {
  panelId: string;
  open: boolean;
  docked: boolean;
  measureDock: (node: HTMLDivElement | null) => void | (() => void);
  /** The docked panel's width, already clamped to the room beside the chat. */
  width: number;
  maxWidth: number;
  resize: (width: number) => void;
  commitWidth: (width: number) => void;
  resetWidth: () => void;
  tab: ContextTab;
  sourceId: string | null;
  citation: Omit<CitationSelection, "trigger"> | null;
  openSourceInPanel: (id: string, citation?: CitationSelection) => void;
  openPanel: () => void;
  closePanel: () => void;
  selectTab: (tab: ContextTab) => void;
  /** A link to a tab from the current URL, keeping the open chat and part. */
  tabHref: (tab: ContextTab, extra?: Record<string, string>, hash?: string) => string;
  /**
   * Called as a panel link navigates. `openerId` names the element focus goes
   * back to when the panel closes, as a citation chip's trigger does.
   */
  followLink: (href?: string, openerId?: string) => void;
  /**
   * Lands on `hash` inside the panel once it is shown. For a link with
   * scroll={false} (Next step): the router then skips its own hash scroll,
   * and the URL may change by its hash alone, which re-renders nothing here.
   */
  landOn: (hash: string) => void;
  /** The latest landOn request; `count` tells a repeated one apart, `from` is the URL it was made on. */
  landing: { hash: string; count: number; from: string };
  toggleId: string;
};

const PanelContext = createContext<ContextControls | null>(null);

/** Citation chips can call this without knowing how the panel is presented. */
export function useResearchContextPanel() {
  return useContext(PanelContext);
}

export function ProjectContextProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const params = useSearchParams();
  const path = usePathname();
  const router = useRouter();
  const key = "thales:research-context:" + userId;
  const panelId = useId();
  const widthKey = "thales:research-panel-width:" + userId;
  // The room right of the project column, chat and panel together. Zero until
  // measured, so the server render and the first paint never dock.
  const [dockWidth, setDockWidth] = useState(0);
  const storedWidth = useSyncExternalStore(subscribePreferences, () => readPreferenceValue(widthKey), emptyPreference);
  // What this tab dragged to; wins over storage, which may be blocked.
  const [sessionWidth, setSessionWidth] = useState<number | null>(null);
  const width = clampPanelWidth(sessionWidth ?? readStoredWidth(storedWidth), dockWidth);
  const measureDock = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const update = () => setDockWidth(node.getBoundingClientRect().width);
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const docked = canDock(dockWidth);
  const [localPreference, setLocalPreference] = useState<Preference | null>(null);
  const [citationSelection, setCitationSelection] = useState<(CitationSelection & { sourceId: string; path: string }) | null>(null);
  const opener = useRef<{ trigger: HTMLElement; path: string } | null>(null);
  const stored = useSyncExternalStore(subscribePreferences, () => readPreferenceValue(key), emptyPreference);
  const preference = localPreference ?? readPreference(stored);
  // The URL says which tab is open (`?panel=`, or an old phase link, tab=).
  // A click answers at once through `pending`, which lapses as soon as the
  // URL it asked for (or any other) arrives.
  const location = path + "?" + params.toString();
  const [pending, setPending] = useState<{ location: string; open: boolean; tab: ContextTab } | null>(null);
  // Dropped, not just ignored: a link back to the URL the panel was closed on
  // would otherwise find that old "closed" answer and stay shut.
  if (pending && pending.location !== location) setPending(null);
  const local = pending?.location === location ? pending : null;
  const urlTab = readPanelSearch(params);
  const tab = local?.tab ?? urlTab ?? preference?.tab ?? "sources";
  const open = local ? local.open : urlTab !== null;
  const requestedSources = open && tab === "sources" && urlTab === "sources" ? params.getAll("source") : [];
  const sourceId = requestedSources.length === 1 ? requestedSources[0] : null;
  const citation = open && citationSelection?.path === path && citationSelection.sourceId === sourceId
    ? citationSelection : null;
  const toggleId = panelId + "-toggle";

  useEffect(() => {
    if (urlTab) savePreference(key, { open: true, tab: urlTab });
  }, [key, urlTab]);

  function remember(value: Preference) {
    setLocalPreference(savePreference(key, value) ? null : value);
  }

  function panelLocation(nextTab?: ContextTab, nextSource?: string, extra?: Record<string, string>) {
    const query = new URLSearchParams(params.toString());
    query.delete("panel");
    query.delete("tab");
    query.delete("source");
    if (nextTab) query.set("panel", nextTab);
    if (nextSource) query.set("source", nextSource);
    for (const [name, value] of Object.entries(extra ?? {})) query.set(name, value);
    const search = query.toString();
    return path + (search ? "?" + search : "") + (nextTab ? "" : window.location.hash);
  }

  function closePanel() {
    // Focus inside a docked panel would fall to the page once it hides.
    const focusInside = (document.getElementById(panelId)?.contains(document.activeElement) ?? false) ||
      Boolean(document.activeElement?.closest("[data-panel-resizer]"));
    setPending({ location, open: false, tab });
    if (urlTab) window.history.replaceState(null, "", panelLocation());
    remember({ open: false, tab });
    setCitationSelection(null);
    const target = opener.current;
    opener.current = null;
    // Run after the shared Dialog has restored its own opening focus.
    window.requestAnimationFrame(() => {
      const button = target?.path === path
        ? (target.trigger.isConnected ? target.trigger : document.getElementById(target.trigger.id))
        : focusInside ? document.getElementById(toggleId) : null;
      button?.focus({ preventScroll: true });
    });
  }

  // Phase tabs read the URL on the server (the open Draft part, Find papers),
  // so every tab is a navigation; the tree stays mounted across it.
  const [landing, setLanding] = useState({ hash: "", count: 0, from: "" });

  function selectTab(next: ContextTab) {
    setPending({ location, open: true, tab: next });
    remember({ open: true, tab: next });
    setCitationSelection(null);
    router.push(panelLocation(next), { scroll: false });
  }

  return (
    <PanelContext.Provider value={{
      panelId, toggleId, open, docked, measureDock, tab, width,
      maxWidth: Math.max(PANEL_MIN, dockWidth - CHAT_MIN),
      resize: setSessionWidth,
      commitWidth: (next) => { setSessionWidth(next); saveWidth(widthKey, next); },
      resetWidth: () => { setSessionWidth(PANEL_DEFAULT); saveWidth(widthKey, PANEL_DEFAULT); },
      sourceId, citation, closePanel, selectTab, landing,
      landOn: (hash) => setLanding((current) => ({ hash, count: current.count + 1, from: window.location.href })),
      tabHref: (next, extra, hash) => panelLocation(next, undefined, extra) + (hash ? "#" + hash : ""),
      openPanel: () => selectTab(tab),
      openSourceInPanel: (id, fromCitation) => {
        setCitationSelection(fromCitation ? { ...fromCitation, sourceId: id, path } : null);
        if (fromCitation) opener.current = { trigger: fromCitation.trigger, path };
        if (tab !== "sources" || id !== sourceId) {
          router.push(panelLocation("sources", id), { scroll: false });
        }
      },
      // A link to another tab keeps the sheet; one leaving the panel closes it.
      followLink: (href, openerId) => {
        const trigger = openerId ? document.getElementById(openerId) : null;
        if (trigger) opener.current = { trigger, path };
        if (docked) return;
        if (href) {
          const target = new URL(href, window.location.href);
          if (target.pathname === path && readPanelSearch(target.searchParams)) return;
        }
        closePanel();
      },
    }}>
      <OpenPartProvider>{children}</OpenPartProvider>
    </PanelContext.Provider>
  );
}

export function ContextPanelToggle() {
  const panel = useResearchContextPanel();
  if (!panel) return null;

  return (
    <button type="button" id={panel.toggleId}
      aria-expanded={panel.open} aria-controls={panel.open ? panel.panelId : undefined}
      aria-haspopup={panel.docked ? undefined : "dialog"}
      aria-label={panel.open ? "Hide project panel" : "Show project panel"}
      onClick={panel.open ? panel.closePanel : panel.openPanel}
      className={"flex h-[30px] shrink-0 items-center gap-1.5 rounded-control border px-2.5 text-meta font-medium text-foreground transition-colors focus-visible:outline-2 focus-visible:outline-ring " +
        (panel.open ? "border-border-stronger bg-surface-2" : "border-border-strong hover:bg-surface-2")}>
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="size-[13px]">
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <path d="M15 4v16" />
      </svg>
      Panel
    </button>
  );
}

/** A link into the panel. One with an `id` gets focus back when the panel closes. */
export function ContextLink({ href, children, className, id, "aria-label": ariaLabel }: {
  href: string; children: ReactNode; className?: string; id?: string; "aria-label"?: string;
}) {
  const panel = useResearchContextPanel();
  return <Link href={href} prefetch={false} id={id} className={className} aria-label={ariaLabel}
    onNavigate={() => panel?.followLink(href, id)}>{children}</Link>;
}

export function ProjectContextPanel({ data }: { data: ProjectContextData }) {
  const panel = useResearchContextPanel();
  // Docked or sheet depends on the measured row, which the server cannot know:
  // render nothing there and during hydration, so a docked page never first
  // paints as a full-screen sheet.
  const hydrated = useSyncExternalStore(noSubscription, () => true, () => false);
  // Mounted from the first open, then only hidden: the Draft editor's unsaved
  // text and each tab's scroll survive closing the panel.
  const [mounted, setMounted] = useState(false);
  if (panel?.open && !mounted) setMounted(true);
  if (!panel || !mounted || !hydrated) return null;

  const content = <ContextTabs data={data} panel={panel} />;

  return panel.docked ? (
    <>
      {panel.open && (
        <PanelResizer width={panel.width} min={PANEL_MIN} max={panel.maxWidth}
          onChange={panel.resize} onCommit={panel.commitWidth} onReset={panel.resetWidth} onEscape={panel.closePanel} />
      )}
      <aside id={panel.panelId} aria-label="Project panel" hidden={!panel.open} style={{ width: panel.width }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            panel.closePanel();
          }
        }}
        className="sticky top-0 h-dvh shrink-0 self-start overflow-y-auto overscroll-contain border-l border-border bg-background pb-32">
        {content}
      </aside>
    </>
  ) : (
    <Dialog id={panel.panelId} variant="sheet" keepMounted
      open={panel.open} title="Project panel" onClose={panel.closePanel}>
      <aside aria-label="Project panel">{content}</aside>
    </Dialog>
  );
}

function ContextTabs({ data, panel }: { data: ProjectContextData; panel: ContextControls }) {
  const tabList = useRef<HTMLDivElement>(null);
  const active = tabs.findIndex(({ id }) => id === panel.tab);
  const byId = (tab: ContextTab) => panel.panelId + "-" + tab;
  const shownDetail = data.sourceDetail?.id === panel.sourceId ? data.sourceDetail : null;
  const selectedRow = useRef<HTMLLIElement>(null);
  // Tabs stay mounted once opened, hidden when inactive.
  const [visited, setVisited] = useState<ReadonlySet<ContextTab>>(() => new Set([panel.tab]));
  if (!visited.has(panel.tab)) setVisited(new Set([...visited, panel.tab]));

  useEffect(() => {
    if (panel.tab !== "sources" || !shownDetail) return;
    // After the drawer's initial focus runs, put focus on the new detail heading.
    const frame = window.requestAnimationFrame(() => {
      const row = selectedRow.current;
      const scrollArea = document.getElementById(panel.panelId);
      if (!row || !scrollArea) return;
      scrollArea.scrollTop += row.getBoundingClientRect().top - scrollArea.getBoundingClientRect().top - 8;
      row.querySelector<HTMLElement>("[data-source-heading]")?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [panel.tab, panel.panelId, panel.citation, shownDetail]);

  // A link into a tab (`?panel=synthesis#synthesis-themes`) lands on its
  // target: the panel is its own scroll area, which the browser's hash scroll
  // reached before the panel existed. A new URL with a new hash lands too: a
  // link with scroll={false} (the project column's Next step) cancels the
  // router's own hash scroll, and may reach the tab that is already open. A
  // query change that keeps the hash it already landed on (a new chat's first
  // reply adds ?chat=) leaves the panel where the student scrolled it.
  const header = useRef<HTMLElement>(null);
  const search = useSearchParams().toString();
  const landed = useRef<{ view: unknown[]; hash: string } | null>(null);
  // The last landOn request that landed. One still open lands even on a hash
  // already landed on: the student asked again, maybe after scrolling away.
  const answered = useRef(0);
  useEffect(() => {
    let requested = panel.landing.count !== answered.current;
    // A request that never landed gives way once the URL has moved on to
    // another hash; the URL it was made on may still show an older one.
    const urlHash = window.location.hash.slice(1);
    if (requested && urlHash && urlHash !== panel.landing.hash && window.location.href !== panel.landing.from) {
      answered.current = panel.landing.count;
      requested = false;
    }
    const hash = requested ? panel.landing.hash : urlHash;
    const view = [panel.tab, panel.panelId, shownDetail];
    const last = landed.current;
    if (!hash) {
      landed.current = { view, hash };
      return;
    }
    if (!requested && last && last.hash === hash && last.view.every((value, index) => value === view[index])) return;
    const frame = window.requestAnimationFrame(() => {
      const target = document.getElementById(decodeURIComponent(hash));
      const scrollArea = document.getElementById(panel.panelId);
      if (!target || !scrollArea || !scrollArea.contains(target) || target.closest("[hidden]")) return;
      const offset = (header.current?.getBoundingClientRect().height ?? 0) + 8;
      // Any later hash scroll (the browser's, the router's) clears the sticky tabs too.
      scrollArea.style.scrollPaddingTop = offset + "px";
      scrollArea.scrollTop += target.getBoundingClientRect().top - scrollArea.getBoundingClientRect().top - offset;
      // Recorded only once it has landed: a cancelled frame (React's dev
      // remount, or a quick second change) must not count as landed.
      landed.current = { view, hash };
      if (requested) answered.current = panel.landing.count;
    });
    return () => window.cancelAnimationFrame(frame);
    // A new source or finding in an already open tab (a second chip) is a new
    // landing too. Declared after the detail effect, so this scroll runs last.
  }, [panel.tab, panel.panelId, shownDetail, search, panel.landing]);

  function onTabKey(event: KeyboardEvent<HTMLDivElement>) {
    const next = event.key === "ArrowRight" ? (active + 1) % tabs.length
      : event.key === "ArrowLeft" ? (active + tabs.length - 1) % tabs.length
      : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : -1;
    if (next < 0) return;
    event.preventDefault();
    tabList.current?.querySelectorAll("button")[next]?.focus();
    panel.selectTab(tabs[next].id);
  }

  return (
    <>
      <header ref={header} className={"sticky top-0 z-10 flex min-h-[52px] items-center gap-1 border-b border-border bg-background px-3" +
        (panel.docked ? "" : " flex-wrap py-2")}>
        <h2 className="sr-only">Project panel</h2>
        {panel.docked ? (
          // First in the DOM, last on screen.
          <button type="button" aria-label="Close panel" title="Close panel" onClick={panel.closePanel}
            className="order-last flex size-[30px] shrink-0 items-center justify-center rounded-control text-muted transition-colors hover:bg-surface-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="size-3.5">
              <path d="m6 6 12 12M6 18 18 6" />
            </svg>
          </button>
        ) : (
          // The sheet covers the chat: the way back is where focus lands.
          <button type="button" onClick={panel.closePanel}
            className="flex h-[30px] w-full shrink-0 items-center gap-1 rounded-control px-1.5 text-meta font-medium text-foreground transition-colors hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-ring sm:w-auto">
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="size-3">
              <path d="m15 18-6-6 6-6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            Back to chat
          </button>
        )}
        <div ref={tabList} role="tablist" aria-label="Panel views" onKeyDown={onTabKey}
          // Wraps rather than scrolls: at the panel's narrower widths a
          // scrolled row hid Citations and Project with no sign they were there.
          className="flex min-w-0 flex-1 flex-wrap items-center gap-0.5 py-1.5">
          {tabs.map(({ id, label }) => (
            <Fragment key={id}>
              {id === DIVIDER_BEFORE && (
                <span data-tab-divider="" aria-hidden="true" className="mx-1 h-4 w-px shrink-0 bg-border-strong" />
              )}
              <button type="button" role="tab" id={byId(id) + "-tab"}
                tabIndex={panel.tab === id ? 0 : -1} aria-selected={panel.tab === id}
                aria-controls={byId(id)}
                onClick={() => { if (panel.tab !== id || panel.sourceId) panel.selectTab(id); }}
                className="h-[30px] shrink-0 rounded-control px-2 text-meta font-medium text-faint transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-selected:bg-active aria-selected:text-foreground">
                {label}
              </button>
            </Fragment>
          ))}
        </div>
      </header>
      {tabs.map(({ id }) => (
        <div key={id} role="tabpanel" id={byId(id)} aria-labelledby={byId(id) + "-tab"}
          hidden={id !== panel.tab} tabIndex={0} data-docked={panel.docked ? "" : undefined}
          className="group/panel @container/panel wrap-anywhere p-4 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
          {visited.has(id) && (id === "sources" ? (
            <ContextSources data={data} panel={panel} selectedRow={selectedRow} detail={shownDetail?.content} />
          ) : data.content[id])}
        </div>
      ))}
    </>
  );
}

function ContextSources({ data, panel, selectedRow, detail }: {
  data: ProjectContextData;
  panel: ContextControls;
  selectedRow: React.Ref<HTMLLIElement>;
  detail?: ReactNode;
}) {
  const [filter, setFilter] = useState("all");
  const root = "/research/" + data.projectId + "?panel=sources";
  const orderedIds = data.sources.map(({ id }) => id);
  const visible = data.sources.filter((source) =>
    source.id === panel.sourceId || filter === "all" || (filter === "no-card" ? !source.hasCard : source.state === filter),
  );
  const selected = visible.some(({ id }) => id === panel.sourceId);

  return (
    <div className="space-y-3">
      {panel.sourceId !== null && (
        <div className="space-y-2">
          <Button type="button" size="sm" variant="ghost" className="-ml-2" onClick={() => panel.selectTab("sources")}>All sources</Button>
          {!selected && <p className="text-ui text-muted">Source unavailable.</p>}
        </div>
      )}
      {data.sourceTools ?? (
        <div className="flex flex-wrap gap-2">
          <ContextLink href={root + "&find=1#scholar-search"} className={buttonVariants({ variant: "secondary", size: "sm" })}>
            Find papers
          </ContextLink>
          {!data.archived && (
            <ContextLink href={root + "&upload=1#source-upload"} className={buttonVariants({ variant: "secondary", size: "sm" })}>
              Upload PDF
            </ContextLink>
          )}
        </div>
      )}
      <label className="flex items-center justify-between gap-2 text-label font-medium text-faint">
        Filter sources
        <select value={filter} onChange={(event) => setFilter(event.target.value)}
          className="h-8 max-w-full rounded-control border border-border-strong bg-background px-2 text-ui font-normal text-foreground focus-visible:outline-2 focus-visible:outline-ring">
          <option value="all">All</option>
          <option value="no-card">No card</option>
          {Object.entries(SOURCE_STATE_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      {visible.length ? (
        <ul className="flex flex-col gap-px">
          {visible.map((source) => {
            const status = cardStatus(source);
            const expanded = source.id === panel.sourceId;
            return (
              <li key={source.id} ref={expanded ? selectedRow : undefined}
                className={expanded ? "my-1.5 rounded-panel border border-border-stronger bg-surface" : "flex items-start gap-1"}>
                <button type="button" aria-expanded={expanded}
                  aria-label={expanded && detail ? source.title + ", open below" : undefined}
                  aria-controls={expanded ? panel.panelId + "-source-detail" : undefined}
                  onClick={() => expanded ? panel.selectTab("sources") : panel.openSourceInPanel(source.id)}
                  className={"w-full min-w-0 space-y-1 p-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-ring " +
                    (expanded ? "rounded-t-panel px-3.5 pt-3" : "flex-1 rounded-row hover:bg-surface-2")}>
                  {expanded ? (
                    // The detail below carries the title, byline and badges,
                    // so the open row only says why it is open.
                    <span className="flex items-center justify-between gap-2 text-label text-faint">
                      {panel.citation
                        ? `Cited ${panel.citation.count} ${panel.citation.count === 1 ? "time" : "times"} in this answer`
                        : "Selected source"}
                      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="size-3 rotate-180">
                        <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </span>
                  ) : null}
                  {!expanded || !detail ? (
                    <>
                      <span className="block text-ui font-medium leading-5 text-foreground">{source.title}</span>
                      <span className="block text-meta text-faint">{sourceByline(source)}</span>
                      <span className="flex flex-wrap items-center gap-1.5">
                        <AccessBadge tier={source.access} />
                        <SourceStateBadge state={source.state} />
                        {!source.metadataVerified && <UnverifiedMetadataBadge compact />}
                      </span>
                      <span className={"block text-meta " + (status.tone === "warning" ? "text-warning" : "text-faint")}>
                        {status.label}
                      </span>
                      {source.state === "EXCLUDED" && source.exclusionReason && (
                        <span className="block text-meta text-muted">Excluded: {source.exclusionReason}</span>
                      )}
                    </>
                  ) : null}
                </button>
                {!expanded && filter === "all" && data.sourceTools !== undefined && (
                  // Order is the student's own arrangement of the list, moved
                  // here with the rest of the Sources phase.
                  <div className="shrink-0 pt-2">
                    <SourceOrderControls projectId={data.projectId} orderedIds={orderedIds} sourceId={source.id} title={source.title} />
                  </div>
                )}
                {expanded && (
                  <div id={panel.panelId + "-source-detail"} className="space-y-3 px-3.5 pb-4 pt-2">
                    {detail ?? <p className="text-ui text-muted">Source unavailable.</p>}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      ) : <p className="text-ui text-muted">{data.sources.length ? "No sources match this filter." : "No sources yet."}</p>}
      {data.sourceNotes}
    </div>
  );
}

/**
 * "Cite" on a source that is in the project but not cited: puts `[@id]` at the
 * caret of the part open in Draft and shows it there. The student saves as
 * usual; nothing is saved here. With no part open there is nowhere to put it.
 */
export function CiteSource({ sourceId, title }: { sourceId: string; title: string }) {
  const panel = useResearchContextPanel();
  const part = useOpenPart();
  if (!part) return <p className="text-meta text-faint">Open a part in Draft to cite this.</p>;

  return (
    <Button type="button" size="sm" variant="secondary" aria-label={"Cite " + title}
      onClick={() => {
        part.insertCitation(sourceId);
        panel?.selectTab("draft");
      }}>
      Cite
    </Button>
  );
}

export function CopyContextReferences({ text }: { text: string }) {
  const [message, setMessage] = useState("");
  return (
    <div>
      <Button type="button" size="sm" variant="secondary" disabled={!text} onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setMessage("References copied.");
        } catch {
          setMessage("Could not copy references.");
        }
      }}>Copy references</Button>
      <span role="status" className="sr-only">{message}</span>
    </div>
  );
}
