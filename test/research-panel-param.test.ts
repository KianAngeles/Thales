import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ResearchPhase } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { PANEL_TABS, panelHref, panelHrefKeepingChat, phaseToPanel, readPanelParam } from "@/src/features/research/domain/panel-param";
import { draftHandoffHref } from "@/src/features/research/domain/write-handoff";

// Research piece 3: `?panel=` is the one URL key for the side panel. Old
// `?tab=<phase>` bookmarks are read as an alias so none of them breaks.

describe("readPanelParam", () => {
  it.each([
    [{ tab: "sources" }, "sources"],
    [{ tab: "SOURCES" }, "sources"],
    [{ tab: ["draft", "review"] }, "draft"],
    [{ panel: "citations" }, "citations"],
    [{ panel: "outputs", tab: "draft" }, "outputs"],
    [{ panel: "nope", tab: "draft" }, "draft"],
    [{ panel: [], tab: [] }, null],
    [{ tab: "citations" }, null],
    [{ tab: "nope" }, null],
    [{ tab: "__proto__" }, null],
    [{}, null],
  ])("reads %j as %s", (params, expected) => {
    expect(readPanelParam(params)).toBe(expected);
  });
});

describe("panel links", () => {
  it("lists the nine tabs in panel order", () => {
    expect(PANEL_TABS).toEqual(["question", "sources", "synthesis", "outline", "draft", "review", "outputs", "citations", "project"]);
  });

  it("builds panel links with extras and a hash", () => {
    expect(panelHref("p 1", "sources", { find: "1" }, "scholar-search")).toBe("/research/p%201?panel=sources&find=1#scholar-search");
    expect(panelHref("p1", "outline")).toBe("/research/p1?panel=outline");
  });

  it("maps every phase to its tab", () => {
    expect(Object.values(ResearchPhase).map(phaseToPanel)).toEqual(["question", "sources", "synthesis", "outline", "draft", "review"]);
  });

  it("keeps the open chat in a panel link, before the hash (piece 5)", () => {
    expect(panelHrefKeepingChat("p1", "chat 1", "draft", { section: "s1", mode: "STRUCTURE" }, "research-draft-section"))
      .toBe("/research/p1?panel=draft&section=s1&mode=STRUCTURE&chat=chat+1#research-draft-section");
    expect(panelHrefKeepingChat("p1", "c1", "sources")).toBe("/research/p1?panel=sources&chat=c1");
  });

  it("is the plain panel link without a chat session", () => {
    expect(panelHrefKeepingChat("p 1", null, "draft", { section: "s1" }, "research-draft-section"))
      .toBe(panelHref("p 1", "draft", { section: "s1" }, "research-draft-section"));
    expect(panelHrefKeepingChat("p1", "", "outline")).toBe(panelHref("p1", "outline"));
  });

  it("the write handoff opens the Draft panel", () => {
    expect(draftHandoffHref("p1", "s1", "COACH")).toBe("/research/p1?panel=draft&section=s1&mode=COACH#research-draft-section");
  });
});

const producers = [
  "src/features/research/ui/research-chat.tsx",
  "src/features/research/ui/project-context-content.tsx",
  "src/features/research/ui/research-landing-composer.tsx",
  "src/features/research/ui/draft-tab.tsx",
  "src/features/research/ui/project-context-panel.tsx",
  "src/features/research/ui/project-workspace.tsx",
  "src/features/research/ui/review-tab.tsx",
  "src/features/research/ui/citation-picker.tsx",
  "src/features/research/ui/write-handoff-card.tsx",
  "src/features/research/ui/add-source-dialog.tsx",
  "src/features/research/domain/write-handoff.ts",
  "src/features/research/server/synthesis-status.ts",
  "src/features/research/actions/sources.ts",
  "src/features/dashboard/domain/up-next.ts",
  "src/ui/layout/app-sidebar.tsx",
  "app/(app)/research/[projectId]/page.tsx",
  "app/(app)/research/[projectId]/sources/[sourceId]/page.tsx",
  "app/api/research/[projectId]/export/route.ts",
];

it("no source file builds or reads a ?tab= research link any more", () => {
  const offenders = producers.filter((file) => {
    const text = readFileSync(join(process.cwd(), file), "utf8");
    return /\?tab=|set\("tab"|get\("tab"\)|getAll\("tab"\)|has\("tab"\)|\{ tab: "|searchParams\.tab\b/.test(text);
  });
  expect(offenders).toEqual([]);
});
