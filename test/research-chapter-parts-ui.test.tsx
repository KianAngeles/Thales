// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { DraftTabSection } from "@/src/features/research/server/section-draft";
import type { OutlineSection } from "@/src/features/research/server/sections";

// The Outline and Draft tabs grouped by chapter (research piece 2a, Task 5).
//
// Chapters are headings with their parts beneath; a "Chapter opening" part is
// listed as "Opening"; writing controls exist only on parts; no control can
// produce an order that splits a chapter from its parts.

vi.mock("@/src/features/research/actions/outline", () => ({
  addPartAction: vi.fn(async () => ({})),
  addSectionAction: vi.fn(async () => ({})),
  addStandardPartsAction: vi.fn(async () => ({})),
  refreshThemePartsAction: vi.fn(async () => ({})),
  refreshFindingsPartsAction: vi.fn(async () => ({})),
  assignNoteAction: vi.fn(),
  assignSourceAction: vi.fn(),
  createOutlineAction: vi.fn(),
  deleteSectionAction: vi.fn(),
  editBriefAction: vi.fn(),
  generateBriefsAction: vi.fn(),
  regenerateBriefAction: vi.fn(),
  renameSectionAction: vi.fn(),
  reorderSectionsAction: vi.fn(),
  setWordTargetAction: vi.fn(),
}));
vi.mock("@/src/features/research/actions/section-text", () => ({ saveSectionTextAction: vi.fn() }));
vi.mock("@/src/features/research/actions/critique", () => ({ critiqueSectionAction: vi.fn() }));
vi.mock("@/src/features/research/actions/draft", () => ({
  generateSectionDraftAction: vi.fn(),
  confirmSectionDraftModeAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

import { OutlineBoard } from "@/src/features/research/ui/outline-board";
import { DraftTab } from "@/src/features/research/ui/draft-tab";

afterEach(cleanup);

const projectId = "p1";

function outlineRow(id: string, order: number, parentId: string | null, title: string, slot: string): OutlineSection {
  return {
    id, order, parentId, title, slot, format: null, brief: null, wordTarget: parentId ? 200 : 1000,
    generationCount: 0, briefEditedAt: null, briefProvider: null, briefWasBackup: null, createdAt: new Date(0), updatedAt: new Date(0),
    projectId, sourceIds: [],
  };
}

const outline = [
  outlineRow("A", 0, null, "The Problem and Its Setting", "introduction"),
  outlineRow("a1", 1, "A", "Chapter opening", "opening"),
  outlineRow("a2", 2, "A", "Background of the Study", "background"),
  outlineRow("B", 3, null, "Review of Related Literature", "rrl"),
  outlineRow("b1", 4, "B", "Themes", "themes"),
  outlineRow("b2", 5, "B", "Synthesis", "synthesis"),
  outlineRow("b3", 6, "B", "Research Gap", "research-gap"),
  outlineRow("E", 7, null, "Appendix", "custom-appendix-x"),
];

function renderBoard(sections = outline, words = new Map([["a1", 120]]), context: { hasHypothesis: boolean; subQuestions: string[]; themeNames?: string[] } = { hasHypothesis: false, subQuestions: [] }) {
  return render(
    <OutlineBoard
      projectId={projectId}
      template="FIVE_CHAPTER"
      partContext={context}
      sections={sections}
      partWords={words}
      sources={[]}
      notes={[]}
      sourceLabels={new Map()}
      qualifyingSourceIds={[]}
      hasResearchQuestion
      hasSynthesis={false}
      wordTarget={10000}
      remainingCredits={100}
      allowanceCredits={100}
    />,
  );
}

const chapterRegion = (name: string) => screen.getByRole("region", { name });

describe("the Outline tab, grouped by chapter", () => {
  it("lists parts under chapter headings and shows 'Opening' for a Chapter opening", () => {
    renderBoard();
    const intro = chapterRegion("The Problem and Its Setting");

    expect(within(intro).getByRole("heading", { name: "Opening" })).toBeTruthy();
    expect(within(intro).getByRole("heading", { name: "Background of the Study" })).toBeTruthy();
    expect(within(intro).queryByText("Chapter opening")).toBeNull();
    expect(within(chapterRegion("Review of Related Literature")).getByRole("heading", { name: "Themes" })).toBeTruthy();
  });

  it("puts source and note assignment on parts only", () => {
    renderBoard();

    // One per part, none for the chapter itself.
    expect(within(chapterRegion("The Problem and Its Setting")).getAllByRole("button", { name: "Assign sources" })).toHaveLength(2);
    expect(within(chapterRegion("The Problem and Its Setting")).getAllByRole("button", { name: "File notes" })).toHaveLength(2);
    expect(within(chapterRegion("Appendix")).queryByRole("button", { name: "Assign sources" })).toBeNull();
    expect(within(chapterRegion("Appendix")).queryByRole("button", { name: "File notes" })).toBeNull();
  });

  it("offers Add standard parts only when starting parts are missing", () => {
    renderBoard();

    expect(within(chapterRegion("The Problem and Its Setting")).getByRole("button", { name: "Add standard parts" })).toBeTruthy();
    expect(within(chapterRegion("Review of Related Literature")).queryByRole("button", { name: "Add standard parts" })).toBeNull();
    // No template parts for a chapter the student named.
    expect(within(chapterRegion("Appendix")).queryByRole("button", { name: "Add standard parts" })).toBeNull();
  });

  it("offers the chapter's missing template parts, then a custom part, in Add part", () => {
    renderBoard();
    fireEvent.click(within(chapterRegion("The Problem and Its Setting")).getByRole("button", { name: /Add part/ }));
    const items = screen.getAllByRole("menuitem").map((item) => item.textContent);

    expect(items).toContain("Objectives");
    expect(items).toContain("Statement of the Problem");
    expect(items).not.toContain("Background of the Study");
    expect(items.at(-1)).toBe("Custom part…");
  });

  it("shows the empty-chapter message and Add part when a chapter has no parts", () => {
    renderBoard();
    const appendix = chapterRegion("Appendix");

    expect(within(appendix).getByText("This chapter has no parts yet.")).toBeTruthy();
    expect(within(appendix).getByRole("button", { name: /Add part/ })).toBeTruthy();
  });

  it("confirms a chapter delete with the parts and writing counts", () => {
    renderBoard();
    fireEvent.click(within(chapterRegion("The Problem and Its Setting")).getByRole("button", { name: "Delete chapter The Problem and Its Setting" }));
    const dialog = screen.getByRole("dialog");

    expect(within(dialog).getByText('Delete "The Problem and Its Setting" and its 2 parts?')).toBeTruthy();
    expect(within(dialog).getByText("1 of them have your writing. This can't be undone.")).toBeTruthy();
  });

  it("leaves out the writing line when no part has any", () => {
    renderBoard(outline, new Map());
    fireEvent.click(within(chapterRegion("Review of Related Literature")).getByRole("button", { name: "Delete chapter Review of Related Literature" }));

    expect(within(screen.getByRole("dialog")).queryByText(/have your writing/)).toBeNull();
  });

  it("move-up on a chapter's first part is disabled; moving a chapter carries its parts", () => {
    renderBoard();
    const intro = chapterRegion("The Problem and Its Setting");
    const firstUp = within(intro).getByRole("button", { name: "Move The Problem and Its Setting — Opening up" });
    const lit = chapterRegion("Review of Related Literature");
    const chapterUp = within(lit).getByRole("button", { name: "Move chapter Review of Related Literature up" });
    const orderOf = (button: HTMLElement) =>
      (button.closest("form")!.querySelector("input[name=orderedIds]") as HTMLInputElement).value;

    expect((firstUp as HTMLButtonElement).disabled).toBe(true);
    expect(orderOf(chapterUp)).toBe("B,b1,b2,b3,A,a1,a2,E");
    expect(orderOf(within(intro).getByRole("button", { name: "Move The Problem and Its Setting — Background of the Study up" })))
      .toBe("A,a2,a1,B,b1,b2,b3,E");
    expect((within(chapterRegion("Appendix")).getByRole("button", { name: "Move chapter Appendix down" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("counts parts, never chapters, in the coverage warnings, naming each with its chapter", () => {
    const sections = outline.map((row) => row.id === "b1" ? { ...row, sourceIds: ["src-a"] } : row);
    render(
      <OutlineBoard projectId={projectId} template="FIVE_CHAPTER" partContext={{ hasHypothesis: false, subQuestions: [] }}
        sections={sections} partWords={new Map()} notes={[]}
        sources={[{ id: "src-a", label: "Hartwell 2011", qualifies: true }, { id: "src-b", label: "Bennett 2012", qualifies: true }]}
        sourceLabels={new Map([["src-a", { id: "src-a", label: "Hartwell 2011" }], ["src-b", { id: "src-b", label: "Bennett 2012" }]])}
        qualifyingSourceIds={["src-a", "src-b"]} hasResearchQuestion hasSynthesis={false} wordTarget={10000}
        remainingCredits={100} allowanceCredits={100} />,
    );
    const text = document.body.textContent ?? "";

    // Five parts, one with a source; the three chapters are not counted.
    expect(text).toContain("4 of 5 parts have no source assigned.");
    expect(text).toContain("The Problem and Its Setting — Background of the Study");
    expect(text).toContain("1 source not assigned to any part.");
  });

  it("counts chapters for the outline's briefs and its word-target strip", () => {
    renderBoard();

    expect(screen.getByRole("button", { name: "Write 3 briefs" })).toBeTruthy();
    expect(document.body.textContent).toContain("across 3 chapters");
  });
});

function draftRow(id: string, order: number, parentId: string | null, title: string, studentContent = ""): DraftTabSection {
  return {
    id, order, parentId, title, wordTarget: null, slot: "custom", format: null, formatOptions: null, aiContentFormat: null, aiDiagram: null, aiProvider: null, aiWasBackup: null, studentContent, aiContent: "", aiContentMode: null,
    aiFirstUsedAt: null, aiStrongestMode: null,
  };
}

const drafts = [
  draftRow("A", 0, null, "Introduction"),
  draftRow("a1", 1, "A", "Chapter opening", "Opening words."),
  draftRow("a2", 2, "A", "Significance of the Study", "Who benefits."),
  draftRow("E", 3, null, "Appendix"),
];

function renderDraft(selected: string | null) {
  return render(
    <DraftTab projectId={projectId} sections={drafts} selectedSectionId={selected} sourceLabels={new Map()}
      timeZone="UTC" assist={null} remainingCredits={1} allowanceCredits={1}
      chapterMenus={new Map([["E", { menu: [], missingStandard: 0, refresh: null }], ["A", { menu: [], missingStandard: 0, refresh: null }]])} />,
  );
}

describe("the Draft tab, grouped by chapter", () => {
  it("a chapter id in ?section= opens its first part", () => {
    renderDraft("A");

    expect(screen.getByRole("heading", { level: 2, name: "Introduction" })).toBeTruthy();
    expect(document.body.textContent).toContain("Opening words.");
  });

  it("names a part with its chapter, and an old section link lands on that part", () => {
    renderDraft("a2");

    expect(screen.getByRole("heading", { level: 2, name: "Introduction — Significance of the Study" })).toBeTruthy();
  });

  it("lists parts under chapter headings, the opening as 'Opening', and links no chapter as writable", () => {
    renderDraft("a1");
    const nav = screen.getByRole("navigation", { name: "Sections" });
    const links = within(nav).getAllByRole("link").map((link) => link.getAttribute("href"));

    expect(within(nav).getByText("Introduction")).toBeTruthy();
    expect(within(nav).getByRole("link", { name: /Opening/ }).getAttribute("aria-current")).toBe("page");
    expect(links).toEqual(["/research/p1?panel=draft&section=a1", "/research/p1?panel=draft&section=a2"]);
  });

  it("numbers repeated part titles within a chapter only, so each chapter's opening is just 'Opening'", () => {
    render(
      <DraftTab projectId={projectId} selectedSectionId="b1" sourceLabels={new Map()} timeZone="UTC" assist={null}
        remainingCredits={1} allowanceCredits={1}
        sections={[
          draftRow("A", 0, null, "Methods"), draftRow("a1", 1, "A", "Chapter opening"),
          draftRow("B", 2, null, "Appendix"), draftRow("b1", 3, "B", "Chapter opening"),
          draftRow("b2", 4, "B", "Table"), draftRow("b3", 5, "B", "Table"),
        ]} />,
    );
    // Each link's label, without its position number or word count.
    const labels = within(screen.getByRole("navigation", { name: "Sections" })).getAllByRole("link")
      .map((link) => link.querySelector(".truncate")?.textContent);

    expect(labels).toEqual(["Opening", "Opening", "Table 1", "Table 2"]);
  });

  it("shows an empty chapter with Add part instead of an editor", () => {
    renderDraft("E");

    expect(screen.getByRole("heading", { level: 2, name: "Appendix" })).toBeTruthy();
    expect(screen.getByText("This chapter has no parts yet.")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Add part/ })).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});

describe("re-split and refresh controls (piece 2b)", () => {
  it("says Add standard parts re-splits the chapter's targets", () => {
    renderBoard();

    expect(within(chapterRegion("The Problem and Its Setting")).getByText("Word targets in this chapter are re-split.")).toBeTruthy();
  });

  it("offers Refresh from Synthesis on the literature chapter only, and only with a new theme", () => {
    renderBoard(outline, new Map(), { hasHypothesis: false, subQuestions: [], themeNames: ["Sleep"] });

    expect(within(chapterRegion("Review of Related Literature")).getByRole("button", { name: "Refresh from Synthesis" })).toBeTruthy();
    expect(within(chapterRegion("The Problem and Its Setting")).queryByRole("button", { name: /Refresh from/ })).toBeNull();
    cleanup();

    renderBoard();
    expect(screen.queryByRole("button", { name: "Refresh from Synthesis" })).toBeNull();
  });

  it("offers Refresh from questions on Results when a question has no part yet", () => {
    const withResults = [
      ...outline.slice(0, 7),
      outlineRow("R", 7, null, "Results and Discussion", "results"),
      outlineRow("r1", 8, "R", "Findings", "findings"),
    ];
    renderBoard(withResults, new Map(), { hasHypothesis: false, subQuestions: ["Q1?"] });

    expect(within(chapterRegion("Results and Discussion")).getByRole("button", { name: "Refresh from questions" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Refresh from Synthesis" })).toBeNull();
  });
});


describe("which AI wrote a brief", () => {
  const brief = { purpose: "Organise by theme.", avoid: "", argument: "", literaturePoints: [], methodology: null, packSourceIds: [] };

  it("is said under the brief's own row, and not under a part that only drafts with it", () => {
    renderBoard(outline.map((row) => row.id === "A"
      ? { ...row, brief, briefProvider: "GROQ" as const, briefWasBackup: true, briefEditedAt: new Date(0) }
      : row));

    expect(screen.getAllByText("Written by Groq, a backup AI. Edited by you.")).toHaveLength(1);
  });
});
