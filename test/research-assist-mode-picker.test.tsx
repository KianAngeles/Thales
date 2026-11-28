// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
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
// - The selection is the section's own stored mode — Coach by default.
// - Draft is a deliberate, confirmed choice; it never switches on in one click.
// - Every request names the one section in view, and the screen has exactly
//   one control that generates.
// - The cost is shown before the click, against what is left today.
// - Coach's answer is shown as questions, apart from the section's text.

const mocks = vi.hoisted(() => ({
  setMode: vi.fn(),
  generate: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("@/src/features/research/actions/draft", () => ({
  setSectionAssistModeAction: mocks.setMode,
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

import { offeredModes, unavailableReason } from "@/src/features/research/domain/assist-mode";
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
    assistMode: DraftAssistMode.COACH,
    offered,
    preference,
    holds: Object.fromEntries(offered.map(({ mode }) => [mode, HOLDS[mode]])),
    hasResearchQuestion: true,
    ...rest,
  };
}

function renderPicker(
  value: SectionAssist = assist(),
  props: Partial<{ hasAiText: boolean; unsavedText: boolean; remainingCredits: number; previewMode: DraftAssistMode }> = {},
) {
  return render(
    <AssistModePicker
      projectId="p1"
      sectionId="sec1"
      sectionTitle="Introduction"
      assist={value}
      previewMode={props.previewMode}
      hasAiText={props.hasAiText ?? false}
      unsavedText={props.unsavedText ?? false}
      remainingCredits={props.remainingCredits ?? 640}
      allowanceCredits={1000}
      sources={sources}
    />,
  );
}

const radio = (name: string) => screen.queryByRole("radio", { name: new RegExp(`^${name}`) });

function sent(mock: typeof mocks.setMode, call = 0) {
  const data = mock.mock.calls[call][1] as FormData;

  return {
    projectId: data.getAll("projectId"),
    sectionId: data.getAll("sectionId"),
    mode: data.getAll("mode"),
  };
}

beforeEach(() => {
  mocks.setMode.mockResolvedValue({ saved: true });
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
    ).toBe("/settings");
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

describe("the selection is the section's own", () => {
  it("preselects a handoff without saving or generating and waits for the editor confirmation", async () => {
    renderPicker(assist(), { previewMode: DraftAssistMode.DRAFT });
    expect((radio("Draft") as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByRole("button", { name: /Generate a draft|Ask the coach/ })).toBeNull();
    expect(mocks.setMode).not.toHaveBeenCalled();
    expect(mocks.generate).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Turn on Draft for this section" }));
    await vi.waitFor(() => expect(mocks.setMode).toHaveBeenCalledOnce());
    expect(sent(mocks.setMode)).toEqual({ projectId: ["p1"], sectionId: ["sec1"], mode: ["DRAFT"] });
    expect(mocks.generate).not.toHaveBeenCalled();
  });

  it("is Coach for a section in Coach, the default", () => {
    renderPicker();

    expect((radio("Coach") as HTMLInputElement).checked).toBe(true);
    expect((radio("Draft") as HTMLInputElement).checked).toBe(false);
  });

  it("is whatever this section stored", () => {
    renderPicker(assist({ assistMode: DraftAssistMode.STRUCTURE }));

    expect((radio("Structure") as HTMLInputElement).checked).toBe(true);
  });

  it("switches to Structure in one click, for this section only", async () => {
    renderPicker();

    fireEvent.click(radio("Structure") as HTMLElement);

    await vi.waitFor(() => expect(mocks.setMode).toHaveBeenCalledTimes(1));
    expect(sent(mocks.setMode)).toEqual({
      projectId: ["p1"],
      sectionId: ["sec1"],
      mode: ["STRUCTURE"],
    });
  });
});

describe("Draft is a deliberate choice", () => {
  it("does not switch on in one click: it asks first, about this section", () => {
    renderPicker();

    fireEvent.click(radio("Draft") as HTMLElement);

    expect(mocks.setMode).not.toHaveBeenCalled();
    expect(screen.getByText("Turn on Draft for “Introduction”?")).toBeTruthy();
    expect((radio("Coach") as HTMLInputElement).checked).toBe(true);
  });

  it("stays off when the student keeps their mode", () => {
    renderPicker();

    fireEvent.click(radio("Draft") as HTMLElement);
    fireEvent.click(screen.getByRole("button", { name: "Keep Coach" }));

    expect(screen.queryByText(/Turn on Draft for/)).toBeNull();
    expect(mocks.setMode).not.toHaveBeenCalled();
  });

  it("switches on only when confirmed, for this section only", async () => {
    renderPicker();

    fireEvent.click(radio("Draft") as HTMLElement);
    fireEvent.click(screen.getByRole("button", { name: "Turn on Draft for this section" }));

    await vi.waitFor(() => expect(mocks.setMode).toHaveBeenCalledTimes(1));
    expect(sent(mocks.setMode)).toEqual({
      projectId: ["p1"],
      sectionId: ["sec1"],
      mode: ["DRAFT"],
    });
  });

  it("says what Draft means for the section's record before it is chosen", () => {
    renderPicker();

    fireEvent.click(radio("Draft") as HTMLElement);

    expect(screen.getByText(/AI-use record says Draft from then on/)).toBeTruthy();
  });
});

describe("generating", () => {
  it("asks for the one section in view, in its own stored mode", async () => {
    renderPicker(assist({ assistMode: DraftAssistMode.STRUCTURE }));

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
    renderPicker(assist({ assistMode: DraftAssistMode.DRAFT }));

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
    renderPicker(assist({ assistMode: DraftAssistMode.DRAFT }));

    fireEvent.click(screen.getByRole("button", { name: "Generate a draft" }));

    expect((await screen.findByRole("status")).textContent).toContain("The credit estimate changed");
    expect(screen.getByRole("radio", { name: /^Draft.*up to 225 credits/ })).toBeTruthy();
    expect(screen.getByText(/We set aside up to 225 of/)).toBeTruthy();
    expect(mocks.generate).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Generate a draft" }));

    expect(await screen.findByText(/We set aside up to 240 of/)).toBeTruthy();
    expect(mocks.generate.mock.calls.map(([, formData]) => formData.get("quotedCredits"))).toEqual(["202", "225"]);
  });

  it("will not start a generation the allowance cannot cover", () => {
    renderPicker(assist({ assistMode: DraftAssistMode.DRAFT }), { remainingCredits: 150 });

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
    renderPicker(assist({ assistMode: DraftAssistMode.DRAFT }), { hasAiText: true });

    fireEvent.click(screen.getByRole("button", { name: "Generate a draft" }));

    expect(mocks.generate).not.toHaveBeenCalled();
    expect(screen.getByText(/replaces the AI text in this section/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Replace the AI text" }));

    await vi.waitFor(() => expect(mocks.generate).toHaveBeenCalledTimes(1));
  });

  it("will not generate in a stored mode the preference no longer allows", () => {
    renderPicker(assist({ preference: "coach_only", assistMode: DraftAssistMode.DRAFT }));

    expect(screen.queryAllByRole("radio").some((entry) => (entry as HTMLInputElement).checked)).toBe(
      false,
    );
    expect(screen.getByText(/set to Draft, which your AI writing help setting no longer allows/)).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Generate a draft" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(screen.getByText(unavailableReason(DraftAssistMode.DRAFT, "preference"))).toBeTruthy();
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
    title: `Section ${order + 1}`,
    order,
    wordTarget: 1000,
    studentContent: "",
    aiContent: "",
    aiContentMode: null,
    aiFirstUsedAt: null,
      aiStrongestMode: null,
  }));

  it("has exactly one control that generates, and it is for the section in view", async () => {
    render(
      <DraftTab
        projectId="p1"
        sections={rows}
        selectedSectionId="sec2"
        sourceLabels={sources}
        timeZone="UTC"
        assist={assist()}
        remainingCredits={640}
        allowanceCredits={1000}
      />,
    );

    const generators = screen
      .getAllByRole("button")
      .filter((button) => /Ask the coach|Generate a/.test(button.textContent ?? ""));

    expect(generators).toHaveLength(1);

    fireEvent.click(generators[0]);

    await vi.waitFor(() => expect(mocks.generate).toHaveBeenCalledTimes(1));
    expect(sent(mocks.generate).sectionId).toEqual(["sec2"]);
  });
});
