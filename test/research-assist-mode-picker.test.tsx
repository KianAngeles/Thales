// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { DraftAssistMode } from "@prisma/client";
import type { DraftTabSection } from "@/src/features/research/server/section-draft";
import type { SectionAssist } from "@/src/features/research/domain/assist-mode";
import type { ClaimSourceLabel } from "@/src/features/research/ui/claim-chip";

// The assist-mode picker (R5-9): D4's gating, made visible.
//
// - It shows what R5-2's `offeredModes` returns and nothing else: a mode the
//   preference excludes is absent, with a line saying where to change it; a
//   mode the section's sources rule out is shown, disabled, with the reason
//   the server would refuse it with.
// - Each visit starts in Coach or the mode requested by a handoff link.
// - Draft is a deliberate, confirmed choice; it never switches on in one click.
// - Every request names the one section in view, and the screen has exactly
//   one control that generates.
// - The cost is shown before the click, against what is left today.
// - Coach's answer is shown as questions, apart from the section's text.

const mocks = vi.hoisted(() => ({
  confirmDraft: vi.fn(),
  generate: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("@/src/features/research/actions/draft", () => ({
  confirmSectionDraftModeAction: mocks.confirmDraft,
  generateSectionDraftAction: mocks.generate,
}));
vi.mock("@/src/features/research/actions/section-text", () => ({
  saveSectionTextAction: vi.fn(),
}));
vi.mock("@/src/features/research/actions/critique", () => ({
  critiqueSectionAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));

import { offeredModes, readInitialAssistMode, unavailableReason } from "@/src/features/research/domain/assist-mode";
import { AssistModePicker } from "@/src/features/research/ui/assist-mode-picker";
import { DraftTab } from "@/src/features/research/ui/draft-tab";

const sources = new Map<string, ClaimSourceLabel>([
  ["src-a", { id: "src-a", label: "Hartwell 2011" }],
]);

const HOLDS = { COACH: 69, STRUCTURE: 109, DRAFT: 202 };

/** An assist built from R5-2's own rule, so these tests surface it rather than restate it. */
function assist(
  overrides: Partial<SectionAssist> & {
    preference?: SectionAssist["preference"];
    hasSources?: boolean;
  } = {},
): SectionAssist {
  const { preference = "up_to_draft", hasSources = true, ...rest } = overrides;
  const offered = offeredModes({ preference, hasAssignedSources: hasSources });

  return {
    offered,
    preference,
    holds: Object.fromEntries(offered.map(({ mode }) => [mode, HOLDS[mode]])),
    hasResearchQuestion: true,
    ...rest,
  };
}

function renderPicker(
  value: SectionAssist = assist(),
  props: Partial<{ hasAiText: boolean; unsavedText: boolean; remainingCredits: number; initialMode: DraftAssistMode; blockedReason: string | null }> = {},
) {
  return render(
    <AssistModePicker
      projectId="p1"
      sectionId="sec1"
      sectionTitle="Introduction"
      assist={value}
      initialMode={props.initialMode}
      hasAiText={props.hasAiText ?? false}
      unsavedText={props.unsavedText ?? false}
      remainingCredits={props.remainingCredits ?? 640}
      allowanceCredits={1000}
      sources={sources}
      blockedReason={props.blockedReason}
    />,
  );
}

const radio = (name: string) => screen.queryByRole("radio", { name: new RegExp(`^${name}`) });

function sent(mock: typeof mocks.confirmDraft, call = 0) {
  const data = mock.mock.calls[call][1] as FormData;

  return {
    projectId: data.getAll("projectId"),
    sectionId: data.getAll("sectionId"),
    mode: data.getAll("mode"),
  };
}

async function confirmDraftInView() {
  fireEvent.click(screen.getByRole("button", { name: "Turn on Draft for this section" }));
  await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Turn on Draft for this section" })).toBeNull());
}

beforeEach(() => {
  mocks.confirmDraft.mockResolvedValue({ draftConfirmation: "test-confirmation" });
  mocks.generate.mockResolvedValue({ saved: true });
});

afterEach(cleanup);

describe("only what the preference permits is offered", () => {
  it("shows Coach alone under coach_only, and says where the others went", () => {
    renderPicker(assist({ preference: "coach_only" }));

    expect(radio("Coach")).toBeTruthy();
    expect(radio("Structure")).toBeNull();
    expect(radio("Draft")).toBeNull();
    expect(screen.getByText(/Structure and Draft aren't offered/)).toBeTruthy();
    expect(screen.getByText(/“Coach only”/)).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Change it in Settings › Research" }).getAttribute("href"),
    ).toBe("/settings#research");
  });

  it("leaves Draft out entirely under up_to_structure", () => {
    renderPicker(assist({ preference: "up_to_structure" }));

    expect(radio("Structure")).toBeTruthy();
    expect(radio("Draft")).toBeNull();
    expect(screen.getByText(/Draft isn't offered/)).toBeTruthy();
  });

  it("offers all three, with no settings line, under up_to_draft", () => {
    renderPicker();

    expect([radio("Coach"), radio("Structure"), radio("Draft")].every(Boolean)).toBe(true);
    expect(screen.queryByText(/offered:/)).toBeNull();
  });
});

describe("a mode the section's sources rule out", () => {
  it("is shown, disabled, with the reason the server would refuse it with", () => {
    renderPicker(assist({ hasSources: false }));

    expect((radio("Structure") as HTMLInputElement).disabled).toBe(true);
    expect((radio("Draft") as HTMLInputElement).disabled).toBe(true);
    expect((radio("Coach") as HTMLInputElement).disabled).toBe(false);
    expect(screen.getByText(unavailableReason(DraftAssistMode.DRAFT, "no-sources"))).toBeTruthy();
    expect(
      screen.getByText(unavailableReason(DraftAssistMode.STRUCTURE, "no-sources")),
    ).toBeTruthy();
  });
});

describe("the selection is local to the current visit", () => {
  it.each([
    [undefined, "Coach", "Ask the coach"],
    ["COACH", "Coach", "Ask the coach"],
    ["STRUCTURE", "Structure", "Generate a scaffold"],
    ["DRAFT", "Draft", "Generate a draft"],
    ["not a mode", "Coach", "Ask the coach"],
  ])("preselects %s on open without confirming or generating", (urlMode, label, button) => {
    const options = assist();
    renderPicker(options, { initialMode: readInitialAssistMode(urlMode, "sec1", "sec1", options) });

    expect((radio(label) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole("button", { name: button }) as HTMLButtonElement).disabled).toBe(urlMode === "DRAFT");
    expect(mocks.confirmDraft).not.toHaveBeenCalled();
    expect(mocks.generate).not.toHaveBeenCalled();
  });

  it("switches to Structure and back to Coach in the current visit", () => {
    renderPicker();

    fireEvent.click(radio("Structure") as HTMLElement);

    expect((radio("Structure") as HTMLInputElement).checked).toBe(true);
    expect(screen.getByRole("button", { name: "Generate a scaffold" })).toBeTruthy();
    fireEvent.click(radio("Coach") as HTMLElement);
    expect((radio("Coach") as HTMLInputElement).checked).toBe(true);
    expect(mocks.confirmDraft).not.toHaveBeenCalled();
    expect(mocks.generate).not.toHaveBeenCalled();
  });
});

describe("Draft is a deliberate choice", () => {
  it("does not switch on in one click: it asks first, about this section", () => {
    renderPicker();

    fireEvent.click(radio("Draft") as HTMLElement);

    expect(mocks.confirmDraft).not.toHaveBeenCalled();
    expect(screen.getByText("Turn on Draft for “Introduction”?")).toBeTruthy();
    expect((radio("Draft") as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole("button", { name: "Generate a draft" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("stays off when the student keeps their mode", () => {
    renderPicker();

    fireEvent.click(radio("Draft") as HTMLElement);
    fireEvent.click(screen.getByRole("button", { name: "Keep Coach" }));

    expect(screen.queryByText(/Turn on Draft for/)).toBeNull();
    expect(mocks.confirmDraft).not.toHaveBeenCalled();
    expect((radio("Coach") as HTMLInputElement).checked).toBe(true);
  });

  it("switches on only when confirmed, for this section only", async () => {
    renderPicker();

    fireEvent.click(radio("Draft") as HTMLElement);
    fireEvent.click(screen.getByRole("button", { name: "Turn on Draft for this section" }));

    await vi.waitFor(() => expect((screen.getByRole("button", { name: "Generate a draft" }) as HTMLButtonElement).disabled).toBe(false));
    expect(mocks.confirmDraft).toHaveBeenCalledOnce();
    expect(sent(mocks.confirmDraft)).toEqual({
      projectId: ["p1"],
      sectionId: ["sec1"],
      mode: ["DRAFT"],
    });
    expect(mocks.generate).not.toHaveBeenCalled();
  });

  it("says what Draft means for the section's record before it is chosen", () => {
    renderPicker();

    fireEvent.click(radio("Draft") as HTMLElement);

    expect(screen.getByText(/AI-use record says Draft from then on/)).toBeTruthy();
  });
});

describe("generating", () => {
  it("asks for the one section in view, in the selected mode", async () => {
    renderPicker(assist(), { initialMode: DraftAssistMode.STRUCTURE });

    fireEvent.click(screen.getByRole("button", { name: "Generate a scaffold" }));

    await vi.waitFor(() => expect(mocks.generate).toHaveBeenCalledTimes(1));
    expect(sent(mocks.generate)).toEqual({
      projectId: ["p1"],
      sectionId: ["sec1"],
      mode: ["STRUCTURE"],
    });
    expect((mocks.generate.mock.calls[0][1] as FormData).get("quotedCredits")).toBe("109");
  });

  it("shows the hold against what is left today, before the click", () => {
    renderPicker(assist(), { initialMode: DraftAssistMode.DRAFT });

    expect(
      screen.getByText("We set aside up to 202 of the 640 credits you have left today (1,000 a day)."),
    ).toBeTruthy();
    expect(within(radio("Coach")!.closest("label")!).getByText("up to 69 credits")).toBeTruthy();
    expect(within(radio("Structure")!.closest("label")!).getByText("up to 109 credits")).toBeTruthy();
  });

  it("shows a higher quote and waits for another click before sending it", async () => {
    mocks.generate
      .mockResolvedValueOnce({ updatedQuote: { sectionId: "sec1", mode: "DRAFT", credits: 225 } })
      .mockResolvedValueOnce({ updatedQuote: { sectionId: "sec1", mode: "DRAFT", credits: 240 } });
    renderPicker(assist(), { initialMode: DraftAssistMode.DRAFT });
    await confirmDraftInView();

    fireEvent.click(screen.getByRole("button", { name: "Generate a draft" }));

    expect((await screen.findByRole("status")).textContent).toContain("The credit estimate changed");
    expect(screen.getByRole("radio", { name: /^Draft.*up to 225 credits/ })).toBeTruthy();
    expect(screen.getByText(/We set aside up to 225 of/)).toBeTruthy();
    expect(mocks.generate).toHaveBeenCalledTimes(1);
    expect((mocks.generate.mock.calls[0][1] as FormData).get("draftConfirmation")).toBe("test-confirmation");

    fireEvent.click(screen.getByRole("button", { name: "Generate a draft" }));

    expect(await screen.findByText(/We set aside up to 240 of/)).toBeTruthy();
    expect(mocks.generate.mock.calls.map(([, formData]) => formData.get("quotedCredits"))).toEqual(["202", "225"]);
  });

  it("will not start a generation the allowance cannot cover", () => {
    renderPicker(assist(), { initialMode: DraftAssistMode.DRAFT, remainingCredits: 150 });

    expect(
      (screen.getByRole("button", { name: "Generate a draft" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(screen.getByText(/needs up to 202 credits and you have 150 left today/)).toBeTruthy();
  });

  it("will not start without a research question", () => {
    renderPicker(assist({ hasResearchQuestion: false }));

    expect(
      (screen.getByRole("button", { name: "Ask the coach" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(screen.getByText(/Save a research question/)).toBeTruthy();
  });

  it("asks before replacing AI text already in the section", async () => {
    renderPicker(assist(), { initialMode: DraftAssistMode.DRAFT, hasAiText: true });
    await confirmDraftInView();

    fireEvent.click(screen.getByRole("button", { name: "Generate a draft" }));

    expect(mocks.generate).not.toHaveBeenCalled();
    expect(screen.getByText(/replaces the AI text in this section/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Replace the AI text" }));

    await vi.waitFor(() => expect(mocks.generate).toHaveBeenCalledTimes(1));
  });

  it("opens in Coach when a handoff mode is unavailable", () => {
    const options = assist({ preference: "coach_only" });
    renderPicker(options, { initialMode: readInitialAssistMode("DRAFT", "sec1", "sec1", options) });
    expect((radio("Coach") as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByRole("button", { name: "Generate a draft" })).toBeNull();
    expect(mocks.generate).not.toHaveBeenCalled();
  });
});

describe("Coach's answer", () => {
  it("is shown as questions, apart from the section, and never as its text", async () => {
    mocks.generate.mockResolvedValueOnce({
      coach: {
        points: [
          {
            decision: "Which claim in your second paragraph needs [@src-a] behind it?",
            considerations: ["Whether the diary studies measure the same thing [@gone]."],
            justifyAgainst: "A reader asking how attention was measured.",
          },
        ],
      },
    });
    renderPicker();

    fireEvent.click(screen.getByRole("button", { name: "Ask the coach" }));

    const answer = await screen.findByRole("region", { name: "From the coach" });

    expect(within(answer).getByText(/aren't saved, and never go into your section/)).toBeTruthy();
    expect(within(answer).getByRole("link", { name: "Hartwell 2011" })).toBeTruthy();
    expect(answer.textContent).toMatch(/\[@gone\]\s*unresolved/);
    expect(screen.queryByRole("region", { name: "Written by AI" })).toBeNull();
    await vi.waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
  });

  it("is about the saved text, and says so when there are unsaved changes", () => {
    renderPicker(assist(), { unsavedText: true });

    expect(screen.getByText(/coach reads your saved text/)).toBeTruthy();
  });
});

describe("the Draft tab", () => {
  const rows: DraftTabSection[] = ["sec1", "sec2", "sec3"].map((id, order) => ({
    id,
    parentId: "chapter-1",
    slot: "custom", format: null, formatOptions: null, aiContentFormat: null, aiDiagram: null, aiProvider: null, aiWasBackup: null,
    title: `Section ${order + 1}`,
    order,
    wordTarget: 1000,
    studentContent: "",
    aiContent: "",
    aiContentMode: null,
    aiFirstUsedAt: null,
    aiStrongestMode: null,
  }));

  const tab = (sections: DraftTabSection[], selectedSectionId: string, options: SectionAssist | null = assist()) => (
    <DraftTab
      projectId="p1"
      // Parts are listed under their chapter, which holds no writing.
      sections={[{ ...sections[0], id: "chapter-1", parentId: null, title: "Chapter One", order: -1, studentContent: "", aiContent: "" }, ...sections]}
      selectedSectionId={selectedSectionId}
      sourceLabels={sources}
      timeZone="UTC"
      assist={options}
      remainingCredits={640}
      allowanceCredits={1000}
    />
  );

  it("opens an existing AI draft in Coach and leaves the draft visible", () => {
    const methods = { ...rows[0], title: "Methods", aiContent: "Saved AI draft.", aiContentMode: DraftAssistMode.DRAFT };
    render(tab([methods], methods.id));

    expect((radio("Coach") as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText("Saved AI draft.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Ask the coach" })).toBeTruthy();
    expect(mocks.generate).not.toHaveBeenCalled();
  });

  it("keeps Draft through an editor update and reopens in Coach after leaving", async () => {
    const { rerender } = render(tab(rows, "sec1"));
    fireEvent.click(radio("Draft") as HTMLElement);
    await confirmDraftInView();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Generate a draft" })));
    expect(mocks.generate).toHaveBeenCalledOnce();
    rerender(tab(rows, "sec1"));
    expect((radio("Draft") as HTMLInputElement).checked).toBe(true);

    // The workspace hides the editor and removes its picker when leaving the tab.
    rerender(tab(rows, "sec1", null));
    expect(radio("Draft")).toBeNull();
    rerender(tab(rows, "sec1"));
    expect((radio("Coach") as HTMLInputElement).checked).toBe(true);
    expect(mocks.generate).toHaveBeenCalledOnce();
  });

  it("resets the selection when changing sections", () => {
    const { rerender } = render(tab(rows, "sec1"));
    fireEvent.click(radio("Structure") as HTMLElement);
    expect((radio("Structure") as HTMLInputElement).checked).toBe(true);

    rerender(tab(rows, "sec2"));
    rerender(tab(rows, "sec1"));
    expect((radio("Coach") as HTMLInputElement).checked).toBe(true);
    expect(mocks.generate).not.toHaveBeenCalled();
  });

  it("has exactly one control that generates, and it is for the section in view", async () => {
    render(tab(rows, "sec2"));

    const generators = screen
      .getAllByRole("button")
      .filter((button) => /Ask the coach|Generate a/.test(button.textContent ?? ""));

    expect(generators).toHaveLength(1);

    fireEvent.click(generators[0]);

    await vi.waitFor(() => expect(mocks.generate).toHaveBeenCalledTimes(1));
    expect(sent(mocks.generate).sectionId).toEqual(["sec2"]);
  });
});

describe("a reason from the part's format (piece 2b)", () => {
  it("disables Structure and Draft with the reason, and leaves Coach to run", () => {
    renderPicker(assist(), { blockedReason: "Pick at least one beneficiary first." });

    expect((radio("Coach") as HTMLInputElement).disabled).toBe(false);
    expect((radio("Structure") as HTMLInputElement).disabled).toBe(true);
    expect((radio("Draft") as HTMLInputElement).disabled).toBe(true);
    expect(screen.getAllByText("Pick at least one beneficiary first.")).toHaveLength(2);
    expect((screen.getByRole("button", { name: "Ask the coach" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("blocks generating when the section was opened in Structure", () => {
    renderPicker(assist(), { blockedReason: "Pick at least one beneficiary first.", initialMode: "STRUCTURE" });

    expect((screen.getByRole("button", { name: "Generate a scaffold" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getAllByText("Pick at least one beneficiary first.").length).toBeGreaterThan(2);
  });
});


describe("which AI coached", () => {
  it("names it when the answer comes back with one", async () => {
    mocks.generate.mockResolvedValueOnce({ coach: { points: [], provider: "GROQ", wasBackup: true } });
    renderPicker();

    fireEvent.click(screen.getByRole("button", { name: "Ask the coach" }));

    const answer = await screen.findByRole("region", { name: "From the coach" });
    expect(within(answer).getByText("Written by Groq, a backup AI")).toBeTruthy();
  });
});
