// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { offeredModes, type SectionAssist } from "@/src/features/research/domain/assist-mode";

// The Format control on a part (research piece 2b, Task 2).
//
// Shown only for parts whose slot has formats; the stored choice reads through
// resolveFormat; Per beneficiary asks who benefits and holds Structure and
// Draft until someone is picked; changing the format marks AI text written for
// another one as outdated and regenerates nothing.

const mocks = vi.hoisted(() => ({ setFormat: vi.fn() }));

vi.mock("@/src/features/research/actions/draft", () => ({
  confirmSectionDraftModeAction: vi.fn(async () => ({})),
  generateSectionDraftAction: vi.fn(async () => ({})),
  setPartFormatAction: mocks.setFormat,
}));
vi.mock("@/src/features/research/actions/section-text", () => ({ saveSectionTextAction: vi.fn() }));
vi.mock("@/src/features/research/actions/critique", () => ({ critiqueSectionAction: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { SectionEditor } from "@/src/features/research/ui/section-editor";

const assist: SectionAssist = {
  offered: offeredModes({ preference: "up_to_draft", hasAssignedSources: true }),
  preference: "up_to_draft",
  holds: { COACH: 40, STRUCTURE: 60, DRAFT: 200 },
  hasResearchQuestion: true,
};

function renderPart(part: { slot: string; format?: string | null; formatOptions?: unknown; aiContent?: string; aiContentFormat?: string | null }) {
  return render(
    <SectionEditor
      projectId="p1"
      section={{
        id: "part-1", title: "Introduction — Significance of the Study", wordTarget: 300,
        studentContent: "My words.", aiContent: part.aiContent ?? "", aiContentMode: part.aiContent ? "DRAFT" : null,
        aiFirstUsed: null, slot: part.slot, format: part.format ?? null, formatOptions: part.formatOptions ?? null,
        aiContentFormat: part.aiContentFormat ?? null,
      }}
      sources={new Map()}
      assist={assist}
      remainingCredits={1000}
      allowanceCredits={1000}
    />,
  );
}

const formatGroup = () => screen.queryByRole("group", { name: "Format" });
const mode = (name: string) => screen.getByRole("radio", { name: new RegExp(`^${name}`) }) as HTMLInputElement;

beforeEach(() => {
  mocks.setFormat.mockReset();
  mocks.setFormat.mockResolvedValue({ saved: true });
});
afterEach(cleanup);

describe("the Format control", () => {
  it("shows the Format control only for parts that have formats", () => {
    renderPart({ slot: "significance" });
    expect(formatGroup()).toBeTruthy();
    cleanup();

    renderPart({ slot: "locale" });
    expect(formatGroup()).toBeNull();
    cleanup();

    renderPart({ slot: "opening" });
    expect(formatGroup()).toBeNull();
  });

  it("selects the default for a missing or foreign stored format, with each format's description", () => {
    renderPart({ slot: "significance", format: "funnel" });
    const group = formatGroup()!;

    expect((within(group).getByRole("radio", { name: /^Per beneficiary/ }) as HTMLInputElement).checked).toBe(true);
    expect(group.textContent).toContain("One paragraph for each group that benefits.");
  });

  it("saves a new format straight away, at no cost", async () => {
    renderPart({ slot: "significance", formatOptions: { beneficiaries: ["Students"] } });
    await act(async () => {
      fireEvent.click(within(formatGroup()!).getByRole("radio", { name: /^Paragraphs/ }));
    });

    const data = mocks.setFormat.mock.calls[0][1] as FormData;
    expect(data.get("projectId")).toBe("p1");
    expect(data.get("sectionId")).toBe("part-1");
    expect(data.get("format")).toBe("paragraphs");
    expect(formatGroup()!.textContent).not.toMatch(/credits/);
  });
});

describe("Per beneficiary", () => {
  it("disables Structure and Draft until a beneficiary is picked, Coach stays available", async () => {
    renderPart({ slot: "significance" });

    expect(screen.getByRole("group", { name: "Who benefits?" })).toBeTruthy();
    expect(mode("Coach").disabled).toBe(false);
    expect(mode("Structure").disabled).toBe(true);
    expect(mode("Draft").disabled).toBe(true);
    expect(screen.getAllByText("Pick at least one beneficiary first.").length).toBeGreaterThan(0);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Students" }));
    });

    expect(screen.getByRole("button", { name: "Students" }).getAttribute("aria-pressed")).toBe("true");
    expect(mode("Structure").disabled).toBe(false);
    expect(mode("Draft").disabled).toBe(false);
    const data = mocks.setFormat.mock.calls.at(-1)![1] as FormData;
    expect(data.get("format")).toBe("per-beneficiary");
    expect(data.get("setBeneficiaries")).toBe("1");
    expect(data.getAll("beneficiary")).toEqual(["Students"]);
  });

  it("offers the suggestions as chips and adds a group typed in with Enter", async () => {
    renderPart({ slot: "significance", formatOptions: { beneficiaries: ["Teachers"] } });
    const group = screen.getByRole("group", { name: "Who benefits?" });

    for (const name of ["Students", "Teachers", "Parents", "School administrators", "Future researchers"]) {
      expect(within(group).getByRole("button", { name })).toBeTruthy();
    }
    expect(within(group).getByRole("button", { name: "Teachers" }).getAttribute("aria-pressed")).toBe("true");

    const input = within(group).getByRole("textbox", { name: "Add a beneficiary" });
    expect(input.getAttribute("placeholder")).toBe("Add…");
    fireEvent.change(input, { target: { value: "Barangay health workers" } });
    await act(async () => {
      fireEvent.keyDown(input, { key: "Enter" });
    });

    expect(within(group).getByRole("button", { name: "Barangay health workers" }).getAttribute("aria-pressed")).toBe("true");
    expect((mocks.setFormat.mock.calls.at(-1)![1] as FormData).getAll("beneficiary")).toEqual(["Teachers", "Barangay health workers"]);
  });

  it("asks nothing about beneficiaries under Paragraphs", () => {
    renderPart({ slot: "significance", format: "paragraphs" });

    expect(screen.queryByRole("group", { name: "Who benefits?" })).toBeNull();
    expect(mode("Structure").disabled).toBe(false);
  });
});

describe("AI text written for another format", () => {
  it("shows the outdated note when the AI text was written for another format", () => {
    renderPart({ slot: "significance", format: "per-beneficiary", formatOptions: { beneficiaries: ["Students"] },
      aiContent: "Some AI text.", aiContentFormat: "paragraphs" });

    expect(screen.getByText("Outdated: written for Paragraphs. Run again to match the new format.")).toBeTruthy();
    // The AI text itself is still shown, untouched.
    expect(screen.getByRole("region", { name: "Written by AI" }).textContent).toContain("Some AI text.");
  });

  it("marks it outdated the moment the format changes, without regenerating", async () => {
    renderPart({ slot: "significance", format: "paragraphs", aiContent: "Some AI text.", aiContentFormat: "paragraphs" });
    expect(screen.queryByText(/^Outdated:/)).toBeNull();

    await act(async () => {
      fireEvent.click(within(formatGroup()!).getByRole("radio", { name: /^Per beneficiary/ }));
    });

    expect(screen.getByText("Outdated: written for Paragraphs. Run again to match the new format.")).toBeTruthy();
  });

  it("says nothing for AI text from before formats existed", () => {
    renderPart({ slot: "significance", format: "paragraphs", aiContent: "Older AI text.", aiContentFormat: null });

    expect(screen.queryByText(/^Outdated:/)).toBeNull();
  });
});

describe("the Conceptual Framework diagram", () => {
  const diagram = { kind: "ipo", input: ["Daily screen time"], process: ["Survey of Grade 10 students"], output: ["Attention scores"] };

  it("renders the diagram boxes above the AI text and copies it as text", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    render(
      <SectionEditor
        projectId="p1"
        section={{
          id: "cf", title: "Introduction — Conceptual Framework", wordTarget: 300, studentContent: "", aiContent: "The framework.",
          aiContentMode: "DRAFT", aiFirstUsed: null, slot: "conceptual-framework", format: "ipo", formatOptions: null,
          aiContentFormat: "ipo", aiDiagram: diagram,
        }}
        sources={new Map()} assist={assist} remainingCredits={1000} allowanceCredits={1000}
      />,
    );
    const figure = screen.getByRole("figure", { name: "AI diagram" });
    const boxes = within(figure).getAllByRole("listitem").filter((item) => item.querySelector("h5"));

    expect(boxes.map((box) => box.querySelector("h5")?.textContent)).toEqual(["Input", "Process", "Output"]);
    expect(figure.textContent).toContain("Survey of Grade 10 students");
    // Above the AI's text, inside the AI's column.
    const region = screen.getByRole("region", { name: "Written by AI" });
    expect(figure.compareDocumentPosition(region) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await act(async () => {
      fireEvent.click(within(figure).getByRole("button", { name: "Copy as text" }));
    });
    expect(writeText).toHaveBeenCalledWith("Input: Daily screen time\nProcess: Survey of Grade 10 students\nOutput: Attention scores");
  });

  it("shows no diagram for a malformed stored value or another part", () => {
    renderPart({ slot: "conceptual-framework", format: "ipo", aiContent: "Text.", aiContentFormat: "ipo" });
    expect(screen.queryByRole("figure", { name: "AI diagram" })).toBeNull();
  });
});
