// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ClaimSourceLabel } from "@/src/features/research/ui/claim-chip";

const mocks = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock("@/src/features/research/actions/section-text", () => ({ saveSectionTextAction: mocks.save }));
vi.mock("@/src/features/research/actions/critique", () => ({ critiqueSectionAction: vi.fn() }));
vi.mock("@/src/features/research/actions/draft", () => ({ generateSectionDraftAction: vi.fn(), setSectionAssistModeAction: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { SectionEditor } from "@/src/features/research/ui/section-editor";

const sources = new Map<string, ClaimSourceLabel>([
  ["s1", { id: "s1", label: "Reyes 2021", title: "Sleep and attention" }],
  ["s2", { id: "s2", label: "Reyes 2021", title: "Screen time and learning" }],
]);
function editor(text = "Alpha beta.", projectSources = sources) {
  return render(<SectionEditor projectId="p1" section={{
    id: "sec1", title: "Introduction", wordTarget: 100, studentContent: text,
    aiContent: "AI words stay separate.", aiContentMode: "DRAFT", aiFirstUsed: "Nov 12, 2026",
  }} sources={projectSources} assist={null} remainingCredits={1000} allowanceCredits={1000} />);
}
function write() {
  const radio = screen.getByRole("radio", { name: "Write" });
  fireEvent.click(radio);
  return screen.getByRole("textbox", { name: "Your writing" }) as HTMLTextAreaElement;
}
function open() { fireEvent.click(screen.getByRole("button", { name: "Insert citation" })); }
function choose() { fireEvent.click(screen.getByRole("button", { name: "Cite Sleep and attention" })); }

beforeEach(() => { mocks.save.mockResolvedValue({ status: "saved" }); });
afterEach(cleanup);

describe("project-only citation insertion", () => {
  it("offers full titles to distinguish sources sharing an author and year", () => {
    editor(); write(); open();
    expect(screen.getByRole("button", { name: "Cite Sleep and attention" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cite Screen time and learning" })).toBeTruthy();
    expect(screen.queryByText("Source from another project")).toBeNull();
    expect(screen.getByText(/does not assign it/)).toBeTruthy();
  });

  it.each(["sleep", "SCREEN", "reyes", "2021", "  Sleep  "])("filters existing project sources by %j", (query) => {
    editor(); write(); open();
    fireEvent.change(screen.getByRole("searchbox", { name: "Find a source" }), { target: { value: query } });
    expect(screen.getAllByRole("button", { name: /^Cite / }).length).toBe(/reyes|2021/i.test(query) ? 2 : 1);
  });

  it("refuses to invent a citation for a missing source and links to Sources", () => {
    editor(); write(); open();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "An invented paper" } });
    expect(screen.queryByRole("button", { name: /^Cite / })).toBeNull();
    expect(screen.getByText(/No project source matches/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Add a source in Sources" }).getAttribute("href")).toBe("/research/p1?panel=sources");
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("explains an empty project without an empty search box", () => {
    editor("", new Map()); open();
    expect(screen.getByText(/There are no sources in this project yet/)).toBeTruthy();
    expect(screen.queryByRole("searchbox")).toBeNull();
  });

  it("Escape closes an empty-source picker from its trigger and restores writing focus", () => {
    editor("", new Map());
    const trigger = screen.getByRole("button", { name: "Insert citation" });
    trigger.focus(); open();
    fireEvent.keyDown(trigger, { key: "Escape" });
    expect(screen.queryByRole("region", { name: "Cite a project source" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Your writing" }));
  });

  it.each([
    [0, "[@s1] Alpha beta."],
    [5, "Alpha [@s1] beta."],
    [10, "Alpha beta [@s1]."],
    [11, "Alpha beta. [@s1]"],
  ])("inserts at caret %i without changing surrounding words", async (position, expected) => {
    editor();
    const textarea = write();
    textarea.focus(); textarea.setSelectionRange(position, position); fireEvent.select(textarea);
    open(); choose();
    expect(textarea.value).toBe(expected);
    expect(screen.queryByRole("region", { name: "Cite a project source" })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(textarea));
    expect(textarea.selectionStart).toBe(expected.indexOf("[@s1]") + "[@s1]".length + (position === 0 ? 1 : 0));
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("preserves selected words and inserts after them", () => {
    editor(); const textarea = write();
    textarea.focus(); textarea.setSelectionRange(0, 5); fireEvent.select(textarea);
    open(); choose();
    expect(textarea.value).toBe("Alpha [@s1] beta.");
    expect(screen.getByText(/Inserted citation to Reyes 2021/)).toBeTruthy();
    expect(screen.getByRole("region", { name: "Written by AI" }).textContent).toContain("AI words stay separate.");
  });

  it("saves the stable marker only when Save is clicked and reads it as a source link", async () => {
    editor(""); const textarea = screen.getByRole("textbox", { name: "Your writing" }) as HTMLTextAreaElement;
    open(); choose();
    expect(textarea.value).toBe("[@s1]");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledWith({ projectId: "p1", sectionId: "sec1", text: "[@s1]", basis: "" }));
    await waitFor(() => expect(screen.queryByText(/Inserted citation to/)).toBeNull());
    fireEvent.click(screen.getByRole("radio", { name: "Preview" }));
    const writing = screen.getByRole("region", { name: "Your writing" });
    expect(within(writing).getByRole("link", { name: "Reyes 2021" }).getAttribute("href")).toBe("/research/p1/sources/s1");
    expect(screen.queryByRole("button", { name: "Insert citation" })).toBeNull();
  });

  it("Escape cancels the picker without editing and returns focus to writing", () => {
    editor(); const textarea = write();
    textarea.focus(); textarea.setSelectionRange(5, 5); fireEvent.select(textarea);
    open(); fireEvent.keyDown(screen.getByRole("searchbox"), { key: "Escape" });
    expect(textarea.value).toBe("Alpha beta.");
    expect(document.activeElement).toBe(textarea);
    expect(textarea.selectionEnd).toBe(5);
    expect(screen.queryByRole("searchbox")).toBeNull();
  });

  it("clears insertion guidance when a citation is discarded", () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    editor(); const textarea = write(); open(); choose();
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(textarea.value).toBe("Alpha beta.");
    expect(screen.queryByText(/Inserted citation to/)).toBeNull();
  });
});
