import type { ResearchPhase } from "@prisma/client";

// The research side panel's one URL key (research piece 3).
//
// `?panel=<tab>` opens a tab beside the chat. Links made before the panel
// existed say `?tab=<phase>`; those are read as an alias, so a bookmark opens
// the matching tab with its other extras (`&find=1`, `&section=`, hashes)
// untouched. Values arrive off the URL, so they are matched against the list
// rather than used as keys, and a repeated param arrives as an array.

export const PANEL_TABS = [
  "question", "sources", "synthesis", "outline", "draft", "review", "outputs", "citations", "project",
] as const;

export type PanelTab = (typeof PANEL_TABS)[number];

/** The six phase tabs: the only values an old `?tab=` link could carry. */
const PHASE_TABS: readonly PanelTab[] = PANEL_TABS.slice(0, 6);

function first(value: string | string[] | null | undefined) {
  const raw = Array.isArray(value) ? value[0] : value;
  return typeof raw === "string" ? raw.toLowerCase() : undefined;
}

export function readPanelParam(params: { panel?: string | string[] | null; tab?: string | string[] | null }): PanelTab | null {
  const panel = first(params.panel);
  const fromPanel = PANEL_TABS.find((tab) => tab === panel);
  if (fromPanel) return fromPanel;
  const tab = first(params.tab);
  return PHASE_TABS.find((phase) => phase === tab) ?? null;
}

/** For client code holding URLSearchParams. */
export function readPanelSearch(params: URLSearchParams): PanelTab | null {
  return readPanelParam({ panel: params.getAll("panel"), tab: params.getAll("tab") });
}

export function panelHref(projectId: string, tab: PanelTab, extra?: Record<string, string>, hash?: string): string {
  const query = new URLSearchParams({ panel: tab, ...extra });
  return "/research/" + encodeURIComponent(projectId) + "?" + query + (hash ? "#" + hash : "");
}

/**
 * A panel link that keeps the open chat (piece 5): `chat=<id>` joins the query,
 * before any hash. Without a session it is exactly `panelHref`.
 */
export function panelHrefKeepingChat(
  projectId: string,
  chatSessionId: string | null,
  tab: PanelTab,
  extra?: Record<string, string>,
  hash?: string,
): string {
  return panelHref(projectId, tab, chatSessionId ? { ...extra, chat: chatSessionId } : extra, hash);
}

export function phaseToPanel(phase: ResearchPhase): PanelTab {
  return phase.toLowerCase() as PanelTab;
}
