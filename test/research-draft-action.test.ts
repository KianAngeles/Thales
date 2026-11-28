import { beforeEach, describe, expect, it, vi } from "vitest";
import { DraftAssistMode, ProgressEventType, UsageFeature } from "@prisma/client";

// actions/draft.ts — the public edge of drafting. A Server Action is a public
// endpoint, so nothing the client sends is trusted:
//
// - The mode gate is re-checked here against the stored preference, through
//   readPreferences (which keeps "no row" and "unrecognised value" apart), and
//   domain/assist-mode.ts. `prisma` is an empty object in this file, so an
//   action that queried the preference column itself would crash the test.
// - A section generates only in the mode it has opted into, so Draft stays
//   opt-in per section rather than per request.
// - Every refusal happens before anything is metered or generated.
// - The pack is the section's own; the project pack is never assembled.
// - Prose is written through the one writer; Coach is returned and never
//   written; the student's text never reaches a prose generation.

const mocks = vi.hoisted(() => ({
  revalidatePath: vi.fn(),
  requireOnboardedAppUser: vi.fn(),
  isAnyChatProviderConfigured: vi.fn(),
  readOwnedProject: vi.fn(),
  readPreferences: vi.fn(),
  assembleSectionPack: vi.fn(),
  assembleSourcePack: vi.fn(),
  readDraftSection: vi.fn(),
  writeGeneratedProse: vi.fn(),
  setSectionAssistMode: vi.fn(),
  runSectionProse: vi.fn(),
  runSectionCoach: vi.fn(),
  proseRequestSize: vi.fn(),
  coachRequestSize: vi.fn(),
  estimatePromptGeneration: vi.fn(),
  runMetered: vi.fn(),
  recordProgressEvent: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/src/lib/db/client", () => ({ prisma: {} }));
vi.mock("@/src/server/progress", () => ({ recordProgressEvent: mocks.recordProgressEvent }));
vi.mock("@/src/server/auth/session", () => ({
  requireOnboardedAppUser: mocks.requireOnboardedAppUser,
}));
vi.mock("@/src/features/study-partner/server/chain", () => ({
  isAnyChatProviderConfigured: mocks.isAnyChatProviderConfigured,
}));
vi.mock("@/src/features/research/server/projects", () => ({
  readOwnedProject: mocks.readOwnedProject,
}));
vi.mock("@/src/features/settings/server/read", () => ({
  readPreferences: mocks.readPreferences,
}));
vi.mock("@/src/features/research/server/source-pack", () => ({
  assembleSectionPack: mocks.assembleSectionPack,
  assembleSourcePack: mocks.assembleSourcePack,
}));
vi.mock("@/src/features/research/server/section-draft", () => ({
  readDraftSection: mocks.readDraftSection,
  writeGeneratedProse: mocks.writeGeneratedProse,
  setSectionAssistMode: mocks.setSectionAssistMode,
}));
vi.mock("@/src/features/research/server/drafting", () => ({
  runSectionProse: mocks.runSectionProse,
  runSectionCoach: mocks.runSectionCoach,
  proseRequestSize: mocks.proseRequestSize,
  coachRequestSize: mocks.coachRequestSize,
}));
vi.mock("@/src/features/usage/domain/estimates", () => ({
  estimatePromptGeneration: mocks.estimatePromptGeneration,
}));
vi.mock("@/src/features/usage/server/meter", async () => {
  const actual = await vi.importActual<
    typeof import("@/src/features/usage/server/meter")
  >("@/src/features/usage/server/meter");

  return { ...actual, runMetered: mocks.runMetered };
});

import {
  generateSectionDraftAction,
  setSectionAssistModeAction,
} from "@/src/features/research/actions/draft";
import { BareCitationError } from "@/src/features/research/server/citation-validation";

const STUDENT_TEXT = "MY OWN WORDS, NOT THE MODEL'S";

const sectionPack = {
  packed: [{ index: 1, id: "s1", title: "Paper one", text: "A relates to B." }],
  excluded: [],
  pack: { byIndex: new Map([[1, "s1"]]), allowed: new Set(["s1"]) },
  rows: [],
  sourceIds: ["s1"],
  assignedCount: 1,
};

const emptyPack = {
  ...sectionPack,
  packed: [],
  pack: { byIndex: new Map(), allowed: new Set() },
  sourceIds: [],
  assignedCount: 0,
};

function section(assistMode: DraftAssistMode) {
  return {
    id: "sec1",
    projectId: "p1",
    title: "Introduction",
    slot: "introduction",
    wordTarget: 1200,
    brief: null,
    assistMode,
    studentContent: STUDENT_TEXT,
  };
}

function form(mode: string, quotedCredits = "42") {
  const data = new FormData();
  data.set("projectId", "p1");
  data.set("sectionId", "sec1");
  data.set("mode", mode);
  data.set("quotedCredits", quotedCredits);
  return data;
}

function preference(researchDraftMode: string) {
  mocks.readPreferences.mockResolvedValue({
    researchDraftMode,
    preferredProvider: "GEMINI",
  });
}

const prose = { kind: "prose", mode: "DRAFT", text: "Generated.", packSourceIds: ["s1"] };
const coachTurn = {
  kind: "coach",
  points: [
    { decision: "Which claim needs a source?", considerations: [], justifyAgainst: "" },
  ],
};

beforeEach(() => {
  mocks.requireOnboardedAppUser.mockResolvedValue({ id: "u1", timeZone: "UTC" });
  mocks.isAnyChatProviderConfigured.mockReturnValue(true);
  mocks.readOwnedProject.mockResolvedValue({
    id: "p1",
    researchQuestion: "How does screen time relate to attention?",
    field: "Education",
    level: "UNDERGRADUATE",
    paperType: "THESIS",
  });
  mocks.assembleSectionPack.mockResolvedValue(sectionPack);
  mocks.proseRequestSize.mockReturnValue({ promptChars: 9000, maxOutputTokens: 8192 });
  mocks.coachRequestSize.mockReturnValue({ promptChars: 6000, maxOutputTokens: 2048 });
  mocks.estimatePromptGeneration.mockReturnValue({ credits: 42 });
  mocks.runMetered.mockImplementation(async (_input, work: () => Promise<unknown>) => ({
    value: await work(),
    usage: {},
  }));
  mocks.runSectionProse.mockResolvedValue(prose);
  mocks.runSectionCoach.mockResolvedValue(coachTurn);
  mocks.writeGeneratedProse.mockResolvedValue(true);
  mocks.setSectionAssistMode.mockResolvedValue(true);
  mocks.recordProgressEvent.mockReset();
  mocks.recordProgressEvent.mockResolvedValue({ id: "event1" });
});

function expectNothingSpentOrWritten() {
  expect(mocks.runMetered).not.toHaveBeenCalled();
  expect(mocks.runSectionProse).not.toHaveBeenCalled();
  expect(mocks.runSectionCoach).not.toHaveBeenCalled();
  expect(mocks.writeGeneratedProse).not.toHaveBeenCalled();
  expect(mocks.recordProgressEvent).not.toHaveBeenCalled();
}

describe("R5-13 draft activity", () => {
  beforeEach(() => { preference("up_to_draft"); });

  it.each([DraftAssistMode.STRUCTURE, DraftAssistMode.DRAFT])("records %s only after its owned write succeeds", async (mode) => {
    mocks.readDraftSection.mockResolvedValue(section(mode));
    expect((await generateSectionDraftAction({}, form(mode))).saved).toBe(true);
    expect(mocks.recordProgressEvent).toHaveBeenCalledExactlyOnceWith({}, {
      userId: "u1", type: ProgressEventType.RESEARCH_SECTION_DRAFTED,
    });
    expect(mocks.writeGeneratedProse.mock.invocationCallOrder[0]).toBeLessThan(mocks.recordProgressEvent.mock.invocationCallOrder[0]);
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/dashboard");
  });

  it("records another successful regeneration as another activity", async () => {
    mocks.readDraftSection.mockResolvedValue(section(DraftAssistMode.DRAFT));
    await generateSectionDraftAction({}, form("DRAFT"));
    await generateSectionDraftAction({}, form("DRAFT"));
    expect(mocks.recordProgressEvent).toHaveBeenCalledTimes(2);
  });

  it.each(["missing", "write failed", "generation failed", "allowance refused"])("records no event when %s", async (failure) => {
    mocks.readDraftSection.mockResolvedValue(section(DraftAssistMode.DRAFT));
    if (failure === "missing") mocks.writeGeneratedProse.mockResolvedValueOnce(false);
    if (failure === "write failed") mocks.writeGeneratedProse.mockRejectedValueOnce(new Error("write failed"));
    if (failure === "generation failed") mocks.runSectionProse.mockRejectedValueOnce(new Error("generation failed"));
    if (failure === "allowance refused") mocks.runMetered.mockRejectedValueOnce(new Error("allowance refused"));
    expect((await generateSectionDraftAction({}, form("DRAFT"))).saved).not.toBe(true);
    expect(mocks.recordProgressEvent).not.toHaveBeenCalled();
  });

  it("does not record Coach or a mode switch", async () => {
    mocks.readDraftSection.mockResolvedValue(section(DraftAssistMode.COACH));
    await generateSectionDraftAction({}, form("COACH"));
    await setSectionAssistModeAction({}, form("DRAFT"));
    expect(mocks.recordProgressEvent).not.toHaveBeenCalled();
  });

  it("keeps a saved draft successful if activity recording fails", async () => {
    mocks.readDraftSection.mockResolvedValue(section(DraftAssistMode.DRAFT));
    mocks.recordProgressEvent.mockRejectedValueOnce(new Error("progress unavailable"));
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await generateSectionDraftAction({}, form("DRAFT"))).saved).toBe(true);
    expect(warning).toHaveBeenCalledWith(expect.stringContaining("could not record a drafted section"));
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/dashboard");
  });
});

describe("the mode gate on generation", () => {
  it("refuses Draft when the preference is coach_only, before anything is metered", async () => {
    preference("coach_only");
    mocks.readDraftSection.mockResolvedValue(section(DraftAssistMode.DRAFT));

    const result = await generateSectionDraftAction({}, form("DRAFT"));

    expect(result.message).toMatch(/Settings/);
    expectNothingSpentOrWritten();
  });

  it("refuses Draft under up_to_structure", async () => {
    preference("up_to_structure");
    mocks.readDraftSection.mockResolvedValue(section(DraftAssistMode.DRAFT));

    const result = await generateSectionDraftAction({}, form("DRAFT"));

    expect(result.message).toBeDefined();
    expectNothingSpentOrWritten();
  });

  it("allows Structure under up_to_structure", async () => {
    preference("up_to_structure");
    mocks.readDraftSection.mockResolvedValue(section(DraftAssistMode.STRUCTURE));

    const result = await generateSectionDraftAction({}, form("STRUCTURE"));

    expect(result.saved).toBe(true);
    expect(mocks.runSectionProse).toHaveBeenCalledWith(
      expect.anything(),
      DraftAssistMode.STRUCTURE,
      "GEMINI",
    );
  });

  it("refuses Structure on a section with no qualifying source", async () => {
    preference("up_to_draft");
    mocks.readDraftSection.mockResolvedValue(section(DraftAssistMode.STRUCTURE));
    mocks.assembleSectionPack.mockResolvedValue(emptyPack);

    const result = await generateSectionDraftAction({}, form("STRUCTURE"));

    expect(result.message).toMatch(/source/);
    expectNothingSpentOrWritten();
  });

  it("refuses a mode the section has not opted into, whatever the preference allows", async () => {
    preference("up_to_draft");
    mocks.readDraftSection.mockResolvedValue(section(DraftAssistMode.COACH));

    const result = await generateSectionDraftAction({}, form("DRAFT"));

    expect(result.message).toMatch(/Switch/);
    expectNothingSpentOrWritten();
  });

  it("refuses a mode that does not exist", async () => {
    preference("up_to_draft");
    mocks.readDraftSection.mockResolvedValue(section(DraftAssistMode.DRAFT));

    const result = await generateSectionDraftAction({}, form("WHOLE_PAPER"));

    expect(result.message).toBeDefined();
    expectNothingSpentOrWritten();
  });

  it("refuses a section that is not the caller's", async () => {
    preference("up_to_draft");
    mocks.readDraftSection.mockResolvedValue(null);

    const result = await generateSectionDraftAction({}, form("DRAFT"));

    expect(result.message).toMatch(/could not be found/);
    expect(mocks.readDraftSection).toHaveBeenCalledWith("u1", "p1", "sec1");
    expectNothingSpentOrWritten();
  });
});

describe("a generation that passes the gate", () => {
  beforeEach(() => {
    preference("up_to_draft");
    mocks.readDraftSection.mockResolvedValue(section(DraftAssistMode.DRAFT));
  });

  it("uses the section's own pack and never assembles the project's", async () => {
    await generateSectionDraftAction({}, form("DRAFT"));

    expect(mocks.assembleSectionPack).toHaveBeenCalledWith("u1", "p1", "sec1");
    expect(mocks.assembleSourcePack).not.toHaveBeenCalled();
    expect(mocks.runSectionProse.mock.calls[0][0].sectionPack).toBe(sectionPack);
  });

  it("never hands the student's text to a prose generation", async () => {
    await generateSectionDraftAction({}, form("DRAFT"));

    expect(JSON.stringify(mocks.runSectionProse.mock.calls[0][0])).not.toContain(
      STUDENT_TEXT,
    );
  });

  it("is metered as RESEARCH_WRITING, sized from the prompt it sends", async () => {
    await generateSectionDraftAction({}, form("DRAFT"));

    expect(mocks.estimatePromptGeneration).toHaveBeenCalledWith({
      promptChars: 9000,
      maxOutputTokens: 8192,
    });
    expect(mocks.runMetered).toHaveBeenCalledWith(
      {
        userId: "u1",
        timeZone: "UTC",
        feature: UsageFeature.RESEARCH_WRITING,
        estimate: { credits: 42 },
        capChargeAtHold: true,
      },
      expect.any(Function),
    );
  });

  it.each(["41", ""])("asks for confirmation before metering a stale or invalid quote (%s)", async (quotedCredits) => {
    const result = await generateSectionDraftAction({}, form("DRAFT", quotedCredits));

    expect(result.updatedQuote).toEqual({ sectionId: "sec1", mode: "DRAFT", credits: 42 });
    expectNothingSpentOrWritten();
  });

  it.each(["42", "80"])("reserves and caps at the server quote when the shown quote was %s", async (shownCredits) => {
    const result = await generateSectionDraftAction({}, form("DRAFT", shownCredits));

    expect(result.saved).toBe(true);
    expect(mocks.runMetered).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ estimate: { credits: 42 }, capChargeAtHold: true }),
      expect.any(Function),
    );
  });

  it.each([DraftAssistMode.COACH, DraftAssistMode.STRUCTURE])("keeps %s settlement uncapped", async (mode) => {
    mocks.readDraftSection.mockResolvedValue(section(mode));

    await generateSectionDraftAction({}, form(mode));

    expect(mocks.runMetered).toHaveBeenCalledOnce();
    expect(mocks.runMetered.mock.calls[0][0].capChargeAtHold).not.toBe(true);
  });

  it("writes the prose through the one writer", async () => {
    const result = await generateSectionDraftAction({}, form("DRAFT"));

    expect(result.saved).toBe(true);
    expect(mocks.writeGeneratedProse).toHaveBeenCalledWith("u1", "p1", "sec1", prose);
  });

  it("generates nothing when the meter refuses", async () => {
    // The meter refusing before `work` runs, as it does at the allowance.
    mocks.runMetered.mockRejectedValueOnce(new Error("Daily allowance used."));

    const result = await generateSectionDraftAction({}, form("DRAFT"));

    expect(result.message).toBeDefined();
    expect(mocks.runSectionProse).not.toHaveBeenCalled();
    expect(mocks.writeGeneratedProse).not.toHaveBeenCalled();
  });

  it("fails honestly, writing nothing, when the draft names a source", async () => {
    mocks.runSectionProse.mockRejectedValueOnce(new BareCitationError(["Smith (2019)"]));

    const result = await generateSectionDraftAction({}, form("DRAFT"));

    expect(result.message).toMatch(/by name/);
    expect(result.message).toMatch(/Nothing was written/);
    expect(mocks.writeGeneratedProse).not.toHaveBeenCalled();
  });
});

describe("Coach", () => {
  beforeEach(() => {
    preference("coach_only");
    mocks.readDraftSection.mockResolvedValue(section(DraftAssistMode.COACH));
  });

  it("is returned to the student and never written to the section", async () => {
    const result = await generateSectionDraftAction({}, form("COACH"));

    expect(result.coach?.points).toEqual(coachTurn.points);
    expect(mocks.writeGeneratedProse).not.toHaveBeenCalled();
  });

  it("reads the student's own text, which is what it coaches", async () => {
    await generateSectionDraftAction({}, form("COACH"));

    expect(mocks.runSectionCoach.mock.calls[0][0].studentText).toBe(STUDENT_TEXT);
  });

  it("works on a section with no source, under the strictest preference", async () => {
    mocks.assembleSectionPack.mockResolvedValue(emptyPack);

    const result = await generateSectionDraftAction({}, form("COACH"));

    expect(result.coach).toBeDefined();
  });
});

describe("the mode gate on switching a section's mode", () => {
  it("refuses Draft when the preference is coach_only", async () => {
    preference("coach_only");
    mocks.readDraftSection.mockResolvedValue(section(DraftAssistMode.COACH));

    const result = await setSectionAssistModeAction({}, form("DRAFT"));

    expect(result.message).toMatch(/Settings/);
    expect(mocks.setSectionAssistMode).not.toHaveBeenCalled();
  });

  it("refuses Draft on a section with no qualifying source", async () => {
    preference("up_to_draft");
    mocks.readDraftSection.mockResolvedValue(section(DraftAssistMode.COACH));
    mocks.assembleSectionPack.mockResolvedValue(emptyPack);

    const result = await setSectionAssistModeAction({}, form("DRAFT"));

    expect(result.message).toMatch(/source/);
    expect(mocks.setSectionAssistMode).not.toHaveBeenCalled();
  });

  it("allows Draft when the preference and the section both allow it", async () => {
    preference("up_to_draft");
    mocks.readDraftSection.mockResolvedValue(section(DraftAssistMode.COACH));

    const result = await setSectionAssistModeAction({}, form("DRAFT"));

    expect(result.saved).toBe(true);
    expect(mocks.setSectionAssistMode).toHaveBeenCalledWith(
      "u1",
      "p1",
      "sec1",
      DraftAssistMode.DRAFT,
    );
  });

  it("always allows going back to Coach", async () => {
    preference("coach_only");
    mocks.readDraftSection.mockResolvedValue(section(DraftAssistMode.DRAFT));
    mocks.assembleSectionPack.mockResolvedValue(emptyPack);

    const result = await setSectionAssistModeAction({}, form("COACH"));

    expect(result.saved).toBe(true);
    expect(mocks.setSectionAssistMode).toHaveBeenCalledWith(
      "u1",
      "p1",
      "sec1",
      DraftAssistMode.COACH,
    );
  });

  it("generates nothing and spends nothing", async () => {
    preference("up_to_draft");
    mocks.readDraftSection.mockResolvedValue(section(DraftAssistMode.COACH));

    await setSectionAssistModeAction({}, form("DRAFT"));

    expectNothingSpentOrWritten();
  });
});
