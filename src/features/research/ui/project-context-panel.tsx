"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  createContext, useCallback, useContext, useEffect, useId, useRef, useState, useSyncExternalStore,
  type KeyboardEvent, type ReactNode,
} from "react";
import { AccessBadge } from "@/src/features/research/ui/access-badge";
import {
  CHAT_MIN, PANEL_DEFAULT, PANEL_MIN, canDock, clampPanelWidth, readStoredWidth,
} from "@/src/features/research/domain/panel-width";
import { PanelResizer } from "@/src/features/research/ui/panel-resizer";
import {
  cardStatus, sourceByline, SourceStateBadge, SOURCE_STATE_LABEL, type SourceRowData,
} from "@/src/features/research/ui/source-row-presentation";
import { Button, buttonVariants } from "@/src/ui/button";
import { Dialog } from "@/src/ui/dialog";

const tabs = [
  { id: "sources", label: "Sources" },
  { id: "outputs", label: "Outputs" },
  { id: "citations", label: "Citations" },
  { id: "project", label: "Project" },
] as const;

type ContextTab = (typeof tabs)[number]["id"];
type Preference = { open: boolean; tab: ContextTab };
type CitationSelection = { count: number; trigger: HTMLButtonElement };

export type ProjectContextData = {
  userId: string;
  projectId: string;
  archived: boolean;
  sources: (SourceRowData & { hasCard: boolean })[];
  sourceDetail: { id: string; content: ReactNode } | null;
  content: Record<Exclude<ContextTab, "sources">, ReactNode>;
};

function parseTab(value: unknown) {
  return tabs.find(({ id }) => id === value)?.id ?? null;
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

const defaultOpenScreen = "(min-width: 1440px)";
function subscribeViewport(onChange: () => void) {
  const defaultOpen = window.matchMedia?.(defaultOpenScreen);
  defaultOpen?.addEventListener("change", onChange);
  return () => defaultOpen?.removeEventListener("change", onChange);
}
const readViewport = () => Boolean(window.matchMedia?.(defaultOpenScreen).matches);
const serverViewport = () => false;
const emptyPreference = () => null;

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
  followLink: () => void;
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
  const defaultOpen = useSyncExternalStore(subscribeViewport, readViewport, serverViewport);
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
  const opener = useRef<{ trigger: HTMLButtonElement; path: string } | null>(null);
  const stored = useSyncExternalStore(subscribePreferences, () => readPreferenceValue(key), emptyPreference);
  const preference = localPreference ?? readPreference(stored);
  const urlTab = parseTab(params.get("panel"));
  const tab = urlTab ?? preference?.tab ?? "sources";
  const requestedSources = urlTab === "sources" ? params.getAll("source") : [];
  const sourceId = requestedSources.length === 1 ? requestedSources[0] : null;
  const open = Boolean(urlTab) || (preference?.open ?? (defaultOpen && docked));
  const citation = open && citationSelection?.path === path && citationSelection.sourceId === sourceId
    ? citationSelection : null;

  useEffect(() => {
    if (urlTab) savePreference(key, { open: true, tab: urlTab });
  }, [key, urlTab]);

  function remember(value: Preference) {
    setLocalPreference(savePreference(key, value) ? null : value);
  }

  function panelLocation(nextTab?: ContextTab, nextSource?: string) {
    const query = new URLSearchParams(params.toString());
    query.delete("panel");
    query.delete("tab");
    query.delete("source");
    if (nextTab) query.set("panel", nextTab);
    if (nextSource) query.set("source", nextSource);
    const search = query.toString();
    return path + (search ? "?" + search : "") + window.location.hash;
  }

  function closePanel() {
    if (urlTab) window.history.replaceState(null, "", panelLocation());
    remember({ open: false, tab });
    setCitationSelection(null);
    const target = opener.current;
    opener.current = null;
    if (target?.path === path) {
      // Run after the shared Dialog has restored its own opening focus.
      window.requestAnimationFrame(() => {
        const button = target.trigger.isConnected ? target.trigger : document.getElementById(target.trigger.id);
        button?.focus({ preventScroll: true });
      });
    }
  }

  function selectTab(next: ContextTab) {
    if (urlTab) window.history.replaceState(null, "", panelLocation());
    remember({ open: true, tab: next });
    setCitationSelection(null);
  }

  return (
    <PanelContext.Provider value={{
      panelId, open, docked, measureDock, tab, width,
      maxWidth: Math.max(PANEL_MIN, dockWidth - CHAT_MIN),
      resize: setSessionWidth,
      commitWidth: (next) => { setSessionWidth(next); saveWidth(widthKey, next); },
      resetWidth: () => { setSessionWidth(PANEL_DEFAULT); saveWidth(widthKey, PANEL_DEFAULT); }, sourceId, citation, closePanel, selectTab,
      openPanel: () => remember({ open: true, tab }),
      openSourceInPanel: (id, fromCitation) => {
        setCitationSelection(fromCitation ? { ...fromCitation, sourceId: id, path } : null);
        if (fromCitation) opener.current = { trigger: fromCitation.trigger, path };
        if (tab !== "sources" || id !== sourceId) {
          router.push(panelLocation("sources", id), { scroll: false });
        }
      },
      followLink: () => { if (!docked) closePanel(); },
    }}>
      {children}
    </PanelContext.Provider>
  );
}

export function ContextPanelToggle() {
  const panel = useResearchContextPanel();
  if (!panel) return null;

  return (
    <button type="button"
      aria-expanded={panel.open} aria-controls={panel.open ? panel.panelId : undefined}
      aria-haspopup={panel.docked ? undefined : "dialog"}
      aria-label={panel.open ? "Hide project context" : "Show project context"}
      onClick={panel.open ? panel.closePanel : panel.openPanel}
      className={"flex h-[30px] shrink-0 items-center gap-1.5 rounded-control border px-2.5 text-meta font-medium text-foreground transition-colors focus-visible:outline-2 focus-visible:outline-ring " +
        (panel.open ? "border-border-stronger bg-surface-2" : "border-border-strong hover:bg-surface-2")}>
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="size-[13px]">
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <path d="M15 4v16" />
      </svg>
      Context
    </button>
  );
}

export function ContextLink({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  const panel = useResearchContextPanel();
  return <Link href={href} prefetch={false} className={className} onNavigate={panel?.followLink}>{children}</Link>;
}

export function ProjectContextPanel({ data }: { data: ProjectContextData }) {
  const panel = useResearchContextPanel();
  if (!panel?.open) return null;

  const content = <ContextTabs data={data} panel={panel} />;

  return panel.docked ? (
    <>
    <PanelResizer width={panel.width} min={PANEL_MIN} max={panel.maxWidth}
      onChange={panel.resize} onCommit={panel.commitWidth} onReset={panel.resetWidth} />
    <aside id={panel.panelId} aria-label="Project context" style={{ width: panel.width }}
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
    <Dialog id={panel.panelId} variant="drawer" drawerPlacement="end"
      open title="Project context" onClose={panel.closePanel}>
      <aside aria-label="Project context">{content}</aside>
    </Dialog>
  );
}

function ContextTabs({ data, panel }: { data: ProjectContextData; panel: ContextControls }) {
  const tabList = useRef<HTMLDivElement>(null);
  const active = tabs.findIndex(({ id }) => id === panel.tab);
  const byId = (tab: ContextTab) => panel.panelId + "-" + tab;
  const shownDetail = data.sourceDetail?.id === panel.sourceId ? data.sourceDetail : null;
  const selectedRow = useRef<HTMLLIElement>(null);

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
      <header className="sticky top-0 z-10 flex min-h-[52px] items-center gap-1 border-b border-border bg-background px-3">
        <h2 className="sr-only">Project context</h2>
        {/* First in the DOM, last on screen: in the drawer it is where focus
            lands, so the way out is one key away. */}
        <button type="button" aria-label="Close context" title="Close context" onClick={panel.closePanel}
          className="order-last flex size-[30px] shrink-0 items-center justify-center rounded-control text-muted transition-colors hover:bg-surface-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="size-3.5">
            <path d="m6 6 12 12M6 18 18 6" />
          </svg>
        </button>
        <div ref={tabList} role="tablist" aria-label="Context views" onKeyDown={onTabKey}
          className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]">
          {tabs.map(({ id, label }) => (
            <button key={id} type="button" role="tab" id={byId(id) + "-tab"}
              tabIndex={panel.tab === id ? 0 : -1} aria-selected={panel.tab === id}
              aria-controls={byId(id)}
              onClick={() => { if (panel.tab !== id) panel.selectTab(id); }}
              className="h-[30px] shrink-0 rounded-control px-2 text-meta font-medium text-faint transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-selected:bg-active aria-selected:text-foreground">
              {label}
            </button>
          ))}
        </div>
      </header>
      {tabs.map(({ id }) => (
        <div key={id} role="tabpanel" id={byId(id)} aria-labelledby={byId(id) + "-tab"}
          hidden={id !== panel.tab} tabIndex={0} className="wrap-anywhere p-4 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
          {id === panel.tab && (id === "sources" ? (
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
                className={expanded ? "my-1.5 rounded-panel border border-border-stronger bg-surface" : undefined}>
                <button type="button" aria-expanded={expanded}
                  aria-label={expanded && detail ? source.title + ", open below" : undefined}
                  aria-controls={expanded ? panel.panelId + "-source-detail" : undefined}
                  onClick={() => expanded ? panel.selectTab("sources") : panel.openSourceInPanel(source.id)}
                  className={"w-full space-y-1 p-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-ring " +
                    (expanded ? "rounded-t-panel px-3.5 pt-3" : "rounded-row hover:bg-surface-2")}>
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
                      </span>
                      <span className={"block text-meta " + (status.tone === "warning" ? "text-warning" : "text-faint")}>
                        {status.label}
                      </span>
                    </>
                  ) : null}
                </button>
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
    </div>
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
