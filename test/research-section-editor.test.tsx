// @vitest-environment jsdom

import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { DraftTabSection } from "@/src/features/research/server/section-draft";
import type { ClaimSourceLabel } from "@/src/features/research/ui/claim-chip";

// The section editor and the Draft tab (R5-8): where the two-column
// separation becomes visible to the student.
//
// - Their writing and the AI's are distinct on screen: the AI's text sits only
//   under "Written by AI", read-only, and theirs never does.
// - A citation renders by what it resolves to. One of this project's sources
//   is a chip linking to it; anything else is shown as unresolved, raw marker
//   and all — never dropped, never a link, in either column.
// - Their words are theirs: the editor holds the stored text exactly and saves
//   exactly what was typed. Nothing is trimmed, normalized or "fixed".
// - The word count is theirs alone, against the section's target.

const mocks = vi.hoisted(() => ({ save: vi.fn(), push: vi.fn() }));

vi.mock("@/src/features/research/actions/section-text", () => ({
  saveSectionTextAction: mocks.save,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: mocks.push }),
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/src/features/research/actions/critique", () => ({
  critiqueSectionAction: vi.fn(),
}));
// The assist-mode picker (R5-9) has its own tests; these keep to R5-8's.
vi.mock("@/src/features/research/actions/draft", () => ({
  generateSectionDraftAction: vi.fn(),
  setSectionAssistModeAction: vi.fn(),
}));

import { SectionEditor } from "@/src/features/research/ui/section-editor";
import { DraftTab } from "@/src/features/research/ui/draft-tab";
import { CiteSource, ProjectContextProvider } from "@/src/features/research/ui/project-context-panel";

type SectionEditorSection = ComponentProps<typeof SectionEditor>["section"];

const projectId = "p1";

// src-gone is cited in both columns and is in neither list: deleted since.
const sources = new Map<string, ClaimSourceLabel>([
  ["src-a", { id: "src-a", label: "Hartwell 2011" }],
  ["src-b", { id: "src-b", label: "Bennett 2012" }],
]);

const STUDENT_TEXT =
  "Screen time is contested [@src-a].  Sleep may matter [@src-gone] [S2].\n\nAs Smith (2019) argued, it varies. ";
const AI_TEXT =
  "Screen time predicts lower attention [@src-b]. Effects vary by age [@src-gone]. A third sentence follows here.";

function section(overrides: Partial<SectionEditorSection> = {}): SectionEditorSection {
  return {
    id: "sec1",
    title: "Introduction",
    wordTarget: 100,
    studentContent: STUDENT_TEXT,
    aiContent: AI_TEXT,
    aiContentMode: "DRAFT",
    aiFirstUsed: "Oct 12, 2026",
    ...overrides,
  };
}

function renderEditor(overrides: Partial<SectionEditorSection> = {}) {
  return render(
    <SectionEditor
      projectId={projectId}
      section={section(overrides)}
      sources={sources}
      assist={null}
      remainingCredits={1000}
      allowanceCredits={1000}
    />,
  );
}

const yours = () => screen.getByRole("region", { name: "Your writing" });
const theirs = () => screen.getByRole("region", { name: "Written by AI" });

function showWrite() {
  fireEvent.click(screen.getByRole("radio", { name: "Write" }));
}

beforeEach(() => {
  mocks.save.mockResolvedValue({ status: "saved" });
});

afterEach(cleanup);

describe("their words and the AI's are distinct on screen", () => {
  it("shows the AI's text only under 'Written by AI', with the mode that wrote it", () => {
    renderEditor();

    expect(theirs().textContent).toContain("Screen time predicts lower attention");
    expect(within(theirs()).getByText("Draft")).toBeTruthy();
    expect(yours().textContent).not.toContain("Screen time predicts lower attention");
  });

  it("shows the student's text only under 'Your writing'", () => {
    renderEditor();

    expect(yours().textContent).toContain("Screen time is contested");
    expect(theirs().textContent).not.toContain("Screen time is contested");
  });

  it("marks a scaffold as a scaffold", () => {
    renderEditor({ aiContentMode: "STRUCTURE" });

    expect(within(theirs()).getByText("Scaffold")).toBeTruthy();
  });

  it("gives the AI's text no way to be edited", () => {
    renderEditor();
    showWrite();

    expect(within(theirs()).queryByRole("textbox")).toBeNull();
    expect(within(yours()).getByRole("textbox")).toBeTruthy();
  });

  it("says when no AI text has been generated, and when AI was used before", () => {
    renderEditor({ aiContent: "", aiContentMode: null, aiFirstUsed: null });
    expect(theirs().textContent).toMatch(/No AI text has been generated/);
    cleanup();

    renderEditor({ aiContent: "", aiFirstUsed: "Oct 12, 2026" });
    expect(theirs().textContent).toMatch(/No AI text is in this section now/);
    expect(theirs().textContent).toMatch(/Oct 12, 2026/);
  });
});

describe("citations render by what they resolve to", () => {
  it("renders a citation to a project source as a chip linking to it", () => {
    renderEditor();

    const chip = within(yours()).getByRole("link", { name: "Hartwell 2011" });

    expect(chip.getAttribute("href")).toBe("/research/p1/sources/src-a");
    expect(yours().textContent).not.toContain("[@src-a]");
  });

  it("shows an unresolved citation as unresolved, as written — never dropped, never a link", () => {
    renderEditor();

    for (const region of [yours(), theirs()]) {
      expect(region.textContent).toContain("[@src-gone]");
      expect(region.textContent).toMatch(/\[@src-gone\]\s*unresolved/);
      expect(
        within(region)
          .queryAllByRole("link")
          .some((link) => link.getAttribute("href")?.includes("src-gone")),
      ).toBe(false);
    }
  });

  it("shows a stray pack marker as unresolved too", () => {
    renderEditor();

    expect(yours().textContent).toMatch(/\[S2\]\s*unresolved/);
  });

  it("renders the AI's resolved citations as chips as well", () => {
    renderEditor();

    expect(within(theirs()).getByRole("link", { name: "Bennett 2012" })).toBeTruthy();
  });

  it("lists the student's citations while they write, unresolved ones flagged", () => {
    renderEditor();
    showWrite();

    expect(within(yours()).getByRole("link", { name: "Hartwell 2011" })).toBeTruthy();
    expect(yours().textContent).toMatch(/\[@src-gone\]\s*unresolved/);
    expect(yours().textContent).toMatch(/exactly as you typed them/);
  });
});

describe("their words are theirs", () => {
  it("holds the stored text exactly, citations and spacing untouched", () => {
    renderEditor();
    showWrite();

    expect((within(yours()).getByRole("textbox") as HTMLTextAreaElement).value).toBe(
      STUDENT_TEXT,
    );
  });

  it("saves exactly what was typed, against the text it started from", async () => {
    renderEditor();
    showWrite();

    const typed = `${STUDENT_TEXT}  And a new line [@nope] with Lee (2020).  `;

    fireEvent.change(within(yours()).getByRole("textbox"), { target: { value: typed } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await vi.waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
    expect(mocks.save).toHaveBeenCalledWith({
      projectId,
      sectionId: "sec1",
      text: typed,
      basis: STUDENT_TEXT,
    });
  });

  it("has nothing to save until something changes", () => {
    renderEditor();

    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("does not cap the text by cutting it short", () => {
    renderEditor();
    showWrite();

    expect(within(yours()).getByRole("textbox").hasAttribute("maxlength")).toBe(false);
  });

  it("keeps their text and offers both ways out when another tab saved first", async () => {
    mocks.save.mockResolvedValueOnce({
      status: "changed",
      message: "This section was saved from another tab or window after you opened it.",
      current: "What the other tab saved.",
    });
    renderEditor();
    showWrite();

    const typed = "My newer paragraph.";
    fireEvent.change(within(yours()).getByRole("textbox"), { target: { value: typed } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const over = (await screen.findByRole("button", {
      name: "Save this version over it",
    })) as HTMLButtonElement;

    await vi.waitFor(() => expect(over.disabled).toBe(false));

    expect((within(yours()).getByRole("textbox") as HTMLTextAreaElement).value).toBe(typed);

    fireEvent.click(over);

    await vi.waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
    expect(mocks.save.mock.calls[1][0]).toMatchObject({
      text: typed,
      basis: "What the other tab saved.",
    });
  });
});

describe("the word count is theirs", () => {
  it("counts the student's words against the target, and never the AI's", () => {
    // 13 words of theirs (markers and a lone full stop are not words); the AI's
    // 14 are counted beside the AI's text only.
    renderEditor();

    expect(screen.getByText("/ 100 words")).toBeTruthy();
    expect(screen.getByText("87 to go · your words only")).toBeTruthy();
    expect(theirs().textContent).toMatch(/14 words, not counted toward your target/);
  });

  it("follows what they type", () => {
    renderEditor({ studentContent: "" });

    fireEvent.change(within(yours()).getByRole("textbox"), {
      target: { value: "One two three [@src-a] four." },
    });

    expect(screen.getByText("96 to go · your words only")).toBeTruthy();
  });

  it("says when a section has no target", () => {
    renderEditor({ wordTarget: null });

    expect(screen.getByText(/no target set/)).toBeTruthy();
  });
});

describe("inside the side panel", () => {
  it("stacks your writing above the AI column until the panel is 720px wide", () => {
    renderEditor();
    const yours = screen.getByRole("region", { name: "Your writing" });
    const ai = screen.getByRole("complementary", { name: "AI help for this section" });
    expect(yours.compareDocumentPosition(ai) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const columns = yours.closest("[data-editor-columns]");
    // Container queries do not run in jsdom: the classes carry the rule, and
    // they answer to the panel's width, not the editor's or the viewport's.
    expect(columns?.className).toContain("@[720px]/panel:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]");
    expect(columns?.className).not.toMatch(/(^|\s)@[0-9]xl:/);
    expect(ai.className).toContain("@[720px]/panel:border-l");
  });
});

describe("the Draft tab", () => {
  const rows: DraftTabSection[] = [
    {
      id: "sec1",
      parentId: "chapter-1",
      slot: "custom", format: null, formatOptions: null, aiContentFormat: null, aiDiagram: null, aiProvider: null, aiWasBackup: null,
      title: "Introduction",
      order: 0,
      wordTarget: 100,
      studentContent: "First section's own words.",
      aiContent: "",
      aiContentMode: null,
      aiFirstUsedAt: null,
      aiStrongestMode: null,
    },
    {
      id: "sec2",
      parentId: "chapter-1",
      slot: "custom", format: null, formatOptions: null, aiContentFormat: null, aiDiagram: null, aiProvider: null, aiWasBackup: null,
      title: "Methodology",
      order: 1,
      wordTarget: null,
      studentContent: "Second section's own words.",
      aiContent: "Second section's AI words.",
      aiContentMode: "STRUCTURE",
      aiStrongestMode: "STRUCTURE",
      aiFirstUsedAt: new Date("2026-10-12T23:30:00Z"),
    },
  ];

  // Parts need their chapter to be listed; it holds no writing of its own.
  const chapter: DraftTabSection = {
    ...rows[0], id: "chapter-1", parentId: null, title: "Chapter One", order: -1, studentContent: "", wordTarget: null,
  };

  function renderTab(selectedSectionId: string | null, sections = rows) {
    return render(
      <DraftTab
        projectId={projectId}
        sections={sections.length ? [chapter, ...sections] : sections}
        selectedSectionId={selectedSectionId}
        sourceLabels={sources}
        timeZone="Asia/Manila"
        assist={null}
        remainingCredits={1000}
        allowanceCredits={1000}
      />,
    );
  }

  it("keeps its parts strip unless the project column shows beside a wide docked panel", () => {
    renderTab("sec2");
    const strip = screen.getByRole("navigation", { name: "Sections" });
    expect(strip.className).toContain("xl:group-data-docked/panel:@[720px]/panel:hidden");
    expect(strip.className).not.toContain("lg:hidden");
  });

  it("opens the section the link names, and only that section's text", () => {
    renderTab("sec2");

    // Named with its chapter (piece 2a).
    expect(screen.getByRole("heading", { level: 2, name: "Chapter One — Methodology" })).toBeTruthy();
    expect(document.body.textContent).toContain("Second section's AI words.");
    expect(document.body.textContent).not.toContain("First section's own words.");
    expect(
      screen.getByRole("link", { name: /Methodology/ }).getAttribute("aria-current"),
    ).toBe("page");
  });

  it("shows the first-use date in the student's own time zone", () => {
    renderTab("sec2");

    // 23:30 UTC on the 12th is the 13th in Manila.
    expect(theirs().textContent).toContain("Oct 13, 2026");
  });

  it("opens the first section for an id that is not in this project", () => {
    renderTab("someone-elses-section");

    expect(screen.getByRole("heading", { level: 2, name: "Chapter One — Introduction" })).toBeTruthy();
  });

  it("links every section, with its own word count and its AI text marked", () => {
    renderTab(null);

    const intro = screen.getByRole("link", { name: /Introduction/ });
    const method = screen.getByRole("link", { name: /Methodology/ });

    expect(intro.getAttribute("href")).toBe("/research/p1?panel=draft&section=sec1");
    expect(intro.textContent).toContain("4 / 100");
    expect(intro.textContent).not.toContain("AI");
    expect(method.textContent).toMatch(/AI text in this section/);
  });

  it("numbers sections that share a title, without changing the titles", () => {
    const appendix = (id: string, order: number): DraftTabSection => ({
      ...rows[0], id, order, title: "Appendix", studentContent: "", wordTarget: null,
    });
    renderTab("app2", [rows[0], appendix("app1", 1), appendix("app2", 2)]);

    const nav = screen.getByRole("navigation", { name: "Sections" });
    expect(within(nav).getByRole("link", { name: /Appendix 1/ }).getAttribute("href"))
      .toBe("/research/p1?panel=draft&section=app1");
    expect(within(nav).getByRole("link", { name: /Appendix 2/ }).getAttribute("aria-current")).toBe("page");
    // A title that appears once is left alone.
    expect(within(nav).getByRole("link", { name: /Introduction/ }).textContent).not.toMatch(/Introduction \d/);
    // The part's own heading keeps its stored title.
    expect(screen.getByRole("heading", { level: 2, name: "Chapter One — Appendix" })).toBeTruthy();
  });

  it("sends a project with no sections to the outline", () => {
    renderTab(null, []);

    expect(
      screen.getByRole("link", { name: "Go to the outline" }).getAttribute("href"),
    ).toBe("/research/p1?panel=outline");
  });
});

const Anchor = "a";

describe("Cite from the side panel's citations list", () => {
  function renderWithCite(withEditor = true) {
    window.history.replaceState(null, "", "/research/p1?panel=citations&section=sec1");
    return render(
      <ProjectContextProvider userId="owner">
        {withEditor ? (
          <SectionEditor projectId={projectId} section={section({ studentContent: "AB" })} sources={sources}
            assist={null} remainingCredits={1000} allowanceCredits={1000} />
        ) : null}
        <CiteSource sourceId="src-b" title="Bennett 2012" />
      </ProjectContextProvider>,
    );
  }

  it("inserts the citation marker at the caret of the open part and opens Draft", () => {
    renderWithCite();
    showWrite();
    const box = within(yours()).getByRole("textbox") as HTMLTextAreaElement;
    box.setSelectionRange(1, 1);
    fireEvent.select(box);
    fireEvent.click(screen.getByRole("button", { name: "Cite Bennett 2012" }));
    // Spaced like the editor's own Insert citation, so words never run together.
    expect(box.value).toBe("A [@src-b] B");
    expect(mocks.push).toHaveBeenLastCalledWith("/research/p1?section=sec1&panel=draft", { scroll: false });
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("inserts at the end when the part was never focused, switching to Write", () => {
    renderWithCite();
    fireEvent.click(screen.getByRole("button", { name: "Cite Bennett 2012" }));
    expect((within(yours()).getByRole("textbox") as HTMLTextAreaElement).value).toBe("AB [@src-b]");
  });

  it("is replaced by a hint when no part is open", () => {
    renderWithCite(false);
    expect(screen.queryByRole("button", { name: /Cite/ })).toBeNull();
    expect(screen.getByText("Open a part in Draft to cite this.")).toBeTruthy();
  });

  it("does not ask before a link that keeps the same part open, since the editor stays mounted", () => {
    window.history.replaceState(null, "", "/research/p1?panel=draft&section=sec1");
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<>
      <SectionEditor projectId={projectId} section={section()} sources={sources}
        assist={null} remainingCredits={1000} allowanceCredits={1000} />
      {/* Plain anchors: the editor's guard watches document clicks on any link. */}
      <Anchor href="/research/p1?panel=synthesis&section=sec1">Synthesis</Anchor>
      <Anchor href="/research/p1?panel=draft&section=sec2">Methods</Anchor>
    </>);
    showWrite();
    fireEvent.change(within(yours()).getByRole("textbox"), { target: { value: "Changed" } });
    fireEvent.click(screen.getByRole("link", { name: "Synthesis" }));
    expect(confirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("link", { name: "Methods" }));
    expect(confirm).toHaveBeenCalledOnce();
    confirm.mockRestore();
  });
});

describe("which AI wrote the AI text", () => {
  it("replaces the 'Written by AI' heading with the name, when it was saved", () => {
    renderEditor({ aiProvider: "GROQ", aiWasBackup: true });

    const region = screen.getByRole("region", { name: "Written by Groq, a backup AI" });
    expect(region.textContent).toContain("Screen time predicts lower attention");
    expect(screen.queryByText("Written by AI")).toBeNull();
  });

  it("carries it from the Draft tab's section to the editor", () => {
    render(
      <DraftTab
        projectId={projectId}
        sections={[{
          id: "sec1", parentId: "ch1", slot: "opening", format: null, formatOptions: null,
          aiContentFormat: null, aiDiagram: null, title: "Background", order: 1, wordTarget: null,
          studentContent: "", aiContent: AI_TEXT, aiContentMode: "DRAFT", aiFirstUsedAt: null,
          aiStrongestMode: null, aiProvider: "GEMINI", aiWasBackup: false,
        }, {
          id: "ch1", parentId: null, slot: "introduction", format: null, formatOptions: null,
          aiContentFormat: null, aiDiagram: null, aiProvider: null, aiWasBackup: null, title: "Introduction", order: 0, wordTarget: null,
          studentContent: "", aiContent: "", aiContentMode: null, aiFirstUsedAt: null, aiStrongestMode: null,
        }]}
        selectedSectionId="sec1"
        sourceLabels={sources}
        timeZone="UTC"
        assist={null}
        remainingCredits={1000}
        allowanceCredits={1000}
      />,
    );

    expect(screen.getByRole("region", { name: "Written by Gemini" })).toBeTruthy();
  });
});
