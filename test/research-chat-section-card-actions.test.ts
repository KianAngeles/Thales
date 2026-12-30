import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DraftAssistMode } from "@prisma/client";

// actions/chat-section-card.ts — running a section card from the chat (piece 5,
// Task 4). The run goes through the editor's own generation core, so the real
// core runs here over mocked edges (the same edges the draft-action tests mock).
//
// - Every refusal comes before anything is written or metered: no assignment,
//   no format, no meter call (Review Focus 2).
// - Tampered ids are ignored or refused: a posted source that is not one of the
//   card's picks, another user's message, a part from another project or a
//   chapter (Review Focus 3).
// - A part deleted after the card was made refuses the stale run (Review Focus 5).
// - The stored card keeps the outcome (mode, part, time), never the prose.

const mocks = vi.hoisted(() => ({
  revalidatePath: vi.fn(),
  requireOnboardedAppUser: vi.fn(),
  isAnyChatProviderConfigured: vi.fn(),
  readOwnedProject: vi.fn(),
  readPreferences: vi.fn(),
  assembleSectionPack: vi.fn(),
  readDraftSection: vi.fn(),
  writeGeneratedProse: vi.fn(),
  runSectionProse: vi.fn(),
  runSectionCoach: vi.fn(),
  proseRequestSize: vi.fn(),
  coachRequestSize: vi.fn(),
  estimatePromptGeneration: vi.fn(),
  runMetered: vi.fn(),
  recordProgressEvent: vi.fn(),
  setSourceAssignment: vi.fn(),
  setPartFormat: vi.fn(),
  setPartAssistMode: vi.fn(),
  messageFindFirst: vi.fn(),
  messageUpdateMany: vi.fn(),
  sectionFindFirst: vi.fn(),
  core: vi.fn(),
  sourceUpdate: vi.fn(),
  sourceUpdateMany: vi.fn(),
  setTriage: vi.fn(),
  triageAction: vi.fn(),
  sectionFindMany: vi.fn(),
  addPart: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/src/lib/db/client", () => ({
  prisma: {
    chatMessage: { findFirst: mocks.messageFindFirst, updateMany: mocks.messageUpdateMany },
    researchSection: { findFirst: mocks.sectionFindFirst, findMany: mocks.sectionFindMany },
    researchSource: { update: mocks.sourceUpdate, updateMany: mocks.sourceUpdateMany },
  },
}));
// Watched: a source's read state is the student's own triage, never the run's.
vi.mock("@/src/features/research/server/sources", async () => {
  const actual = await vi.importActual<typeof import("@/src/features/research/server/sources")>(
    "@/src/features/research/server/sources",
  );
  return { ...actual, setTriage: mocks.setTriage };
});
vi.mock("@/src/features/research/actions/sources", () => ({ setSourceTriageAction: mocks.triageAction }));
vi.mock("@/src/features/research/actions/outline", () => ({ addPartAction: mocks.addPart }));
vi.mock("@/src/server/progress", () => ({ recordProgressEvent: mocks.recordProgressEvent }));
vi.mock("@/src/server/auth/session", () => ({ requireOnboardedAppUser: mocks.requireOnboardedAppUser }));
vi.mock("@/src/features/study-partner/server/chain", () => ({
  isAnyChatProviderConfigured: mocks.isAnyChatProviderConfigured,
}));
vi.mock("@/src/features/research/server/projects", () => ({ readOwnedProject: mocks.readOwnedProject }));
vi.mock("@/src/features/settings/server/read", () => ({ readPreferences: mocks.readPreferences }));
vi.mock("@/src/features/research/server/source-pack", () => ({
  assembleSectionPack: mocks.assembleSectionPack,
  assembleSourcePack: vi.fn(),
  packFromSources: vi.fn(),
}));
vi.mock("@/src/features/research/server/section-draft", () => ({
  readDraftSection: mocks.readDraftSection,
  writeGeneratedProse: mocks.writeGeneratedProse,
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
  const actual = await vi.importActual<typeof import("@/src/features/usage/server/meter")>(
    "@/src/features/usage/server/meter",
  );
  return { ...actual, runMetered: mocks.runMetered };
});
vi.mock("@/src/features/research/server/sections", () => ({
  setSourceAssignment: mocks.setSourceAssignment,
  setPartFormat: mocks.setPartFormat,
  setPartAssistMode: mocks.setPartAssistMode,
}));
vi.mock("@/src/features/research/server/chat-search", () => ({ annotateResearchCards: vi.fn() }));
// The real core, watched: the card must call it exactly once on a run.
vi.mock("@/src/features/research/server/generate-section-draft", async () => {
  const actual = await vi.importActual<typeof import("@/src/features/research/server/generate-section-draft")>(
    "@/src/features/research/server/generate-section-draft",
  );
  mocks.core.mockImplementation(actual.generateSectionDraft);
  return { ...actual, generateSectionDraft: mocks.core };
});

import { readResearchCard, storeResearchCard, type SectionCard } from "@/src/features/research/domain/chat-reply";
import { unavailableReason } from "@/src/features/research/domain/assist-mode";
import {
  addSectionCardPartAction,
  runSectionCardAction,
  setSectionCardTargetAction,
} from "@/src/features/research/actions/chat-section-card";
import { RESEARCH_QUESTION_REQUIRED } from "@/src/features/research/server/generate-section-draft";

const PROSE = "GENERATED PROSE THAT MUST NEVER REACH THE CHAT";
const STUDENT_TEXT = "MY OWN WORDS";

const sectionPack = {
  packed: [{ index: 1, id: "s1", title: "Paper one", text: "A relates to B." }],
  excluded: [],
  pack: { byIndex: new Map([[1, "s1"]]), allowed: new Set(["s1"]) },
  rows: [],
  sourceIds: ["s1"],
  assignedCount: 1,
};

const baseCard = (over: Partial<SectionCard> = {}): SectionCard => ({
  kind: "section",
  sectionId: "part1",
  candidateIds: [],
  missingPart: null,
  pickedSourceIds: ["s1", "s2"],
  format: null,
  outcome: null,
  ...over,
});

let storedCard: SectionCard;

const partRow = (over: Record<string, unknown> = {}) => ({
  id: "part1", projectId: "p1", parentId: "ch1", slot: "significance", format: null, formatOptions: null, ...over,
});

function draftSection() {
  return {
    id: "part1", projectId: "p1", title: "Significance of the Study", slot: "significance", wordTarget: 600,
    brief: null, assistMode: DraftAssistMode.COACH, studentContent: STUDENT_TEXT, format: null, beneficiaries: [],
  };
}

function runForm(fields: Record<string, string | string[]> = {}) {
  const data = new FormData();
  const values: Record<string, string | string[]> = {
    projectId: "p1", sessionId: "chat1", messageId: "msg1", mode: "STRUCTURE", quotedCredits: "42",
    sourceId: ["s1", "s2"], ...fields,
  };
  for (const [key, value] of Object.entries(values)) {
    for (const entry of Array.isArray(value) ? value : [value]) data.append(key, entry);
  }
  return data;
}

function targetForm(sectionId: string, fields: Record<string, string> = {}) {
  const data = new FormData();
  for (const [key, value] of Object.entries({ projectId: "p1", sessionId: "chat1", messageId: "msg1", sectionId, ...fields })) {
    data.set(key, value);
  }
  return data;
}

function preference(researchDraftMode: string) {
  mocks.readPreferences.mockResolvedValue({ researchDraftMode, preferredProvider: "GEMINI" });
}

beforeEach(() => {
  storedCard = baseCard();
  mocks.requireOnboardedAppUser.mockResolvedValue({ id: "u1", timeZone: "UTC" });
  mocks.isAnyChatProviderConfigured.mockReturnValue(true);
  mocks.readOwnedProject.mockResolvedValue({
    id: "p1", researchQuestion: "Does sleep help memory?", field: "Education", level: "UNDERGRADUATE", paperType: "THESIS",
  });
  preference("up_to_draft");
  mocks.assembleSectionPack.mockResolvedValue(sectionPack);
  mocks.readDraftSection.mockResolvedValue(draftSection());
  mocks.writeGeneratedProse.mockResolvedValue(true);
  mocks.proseRequestSize.mockReturnValue({ promptChars: 9000, maxOutputTokens: 8192 });
  mocks.coachRequestSize.mockReturnValue({ promptChars: 6000, maxOutputTokens: 2048 });
  mocks.estimatePromptGeneration.mockReturnValue({ credits: 42 });
  mocks.runMetered.mockImplementation(async (_input, work: () => Promise<unknown>) => ({ value: await work(), usage: {} }));
  mocks.runSectionProse.mockResolvedValue({ kind: "prose", mode: "STRUCTURE", text: PROSE, packSourceIds: ["s1"] });
  mocks.runSectionCoach.mockResolvedValue({
    kind: "coach", points: [{ decision: "Who benefits first?", considerations: ["Teachers"], justifyAgainst: "" }], provider: "GEMINI",
  });
  mocks.recordProgressEvent.mockResolvedValue({ id: "e1" });
  mocks.setSourceAssignment.mockResolvedValue({ ok: true });
  mocks.setPartFormat.mockResolvedValue(true);
  mocks.setPartAssistMode.mockResolvedValue(true);
  // The message lookup honours its owner scope, as the database would.
  mocks.messageFindFirst.mockImplementation(async ({ where }: { where: Record<string, unknown> & { session: Record<string, unknown> } }) =>
    where.id === "msg1" && where.sessionId === "chat1" && where.session.userId === "u1" &&
    where.session.researchProjectId === "p1"
      ? { id: "msg1", content: storeResearchCard(storedCard) }
      : null);
  mocks.messageUpdateMany.mockResolvedValue({ count: 1 });
  mocks.sectionFindFirst.mockImplementation(async ({ where }: { where: { id: string; userId: string } }) =>
    where.id === "part1" && where.userId === "u1" ? partRow() : null);
});

function storedWrite(): SectionCard | null {
  const call = mocks.messageUpdateMany.mock.calls[0];
  if (!call) return null;
  return readResearchCard(call[0].data.content) as SectionCard | null;
}

function expectNothingWrittenOrMetered() {
  expect(mocks.setSourceAssignment).not.toHaveBeenCalled();
  expect(mocks.setPartFormat).not.toHaveBeenCalled();
  expect(mocks.setPartAssistMode).not.toHaveBeenCalled();
  expect(mocks.runMetered).not.toHaveBeenCalled();
  expect(mocks.writeGeneratedProse).not.toHaveBeenCalled();
  expect(mocks.messageUpdateMany).not.toHaveBeenCalled();
}

describe("runSectionCardAction", () => {
  // Every run, refused or not, in any mode: no source's read state changes.
  // Marking Read is the student's own click in Sources or on the card.
  afterEach(() => {
    expect(mocks.setTriage).not.toHaveBeenCalled();
    expect(mocks.triageAction).not.toHaveBeenCalled();
    expect(mocks.sourceUpdate).not.toHaveBeenCalled();
    expect(mocks.sourceUpdateMany).not.toHaveBeenCalled();
    for (const [, input] of mocks.setSourceAssignment.mock.calls) expect(Object.keys(input).sort()).toEqual(["assigned", "sectionId", "sourceId"]);
  });

  it("runs Structure: assigns the kept picks, saves the format, calls the core once, stores only the outcome", async () => {
    const result = await runSectionCardAction({}, runForm({ format: "paragraphs" }));

    expect(result.saved).toBe(true);
    expect(mocks.setSourceAssignment).toHaveBeenCalledTimes(2);
    expect(mocks.setSourceAssignment).toHaveBeenCalledWith("u1", { sectionId: "part1", sourceId: "s1", assigned: true });
    expect(mocks.setSourceAssignment).toHaveBeenCalledWith("u1", { sectionId: "part1", sourceId: "s2", assigned: true });
    expect(mocks.setPartFormat).toHaveBeenCalledExactlyOnceWith("u1", "part1", { format: "paragraphs", beneficiaries: undefined });
    expect(mocks.core).toHaveBeenCalledExactlyOnceWith(
      { id: "u1", timeZone: "UTC", startedAt: expect.any(Number) },
      { projectId: "p1", sectionId: "part1", mode: "STRUCTURE", quotedCredits: "42", draftConfirmed: true },
    );
    expect(mocks.runMetered).toHaveBeenCalledOnce();
    // Assignments and the format land before the core reads the section's pack.
    expect(mocks.setSourceAssignment.mock.invocationCallOrder[1]).toBeLessThan(mocks.core.mock.invocationCallOrder[0]);
    expect(mocks.setPartFormat.mock.invocationCallOrder[0]).toBeLessThan(mocks.core.mock.invocationCallOrder[0]);
    expect(mocks.writeGeneratedProse).toHaveBeenCalledOnce();

    const write = mocks.messageUpdateMany.mock.calls[0][0];
    expect(write.where).toMatchObject({ id: "msg1", session: { userId: "u1" } });
    expect(write.data.content).not.toContain(PROSE);
    expect(storedWrite()?.outcome).toEqual({ status: "written", mode: "STRUCTURE", sectionId: "part1", at: expect.any(String) });
    expect(mocks.setPartAssistMode).toHaveBeenCalledExactlyOnceWith("u1", "p1", "part1", "STRUCTURE");
    expect(result.done).toEqual({
      href: "/research/p1?panel=draft&section=part1&mode=STRUCTURE&chat=chat1#research-draft-section",
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/research/p1");
  });

  it("stores Coach's points on the card and writes nothing to the part", async () => {
    const result = await runSectionCardAction({}, runForm({ mode: "COACH" }));

    expect(result.coach?.points).toHaveLength(1);
    expect(mocks.writeGeneratedProse).not.toHaveBeenCalled();
    expect(storedWrite()?.outcome).toEqual({
      status: "coached", sectionId: "part1", at: expect.any(String),
      points: [{ decision: "Who benefits first?", considerations: ["Teachers"], justifyAgainst: "" }],
      provider: "GEMINI", wasBackup: false,
    });
    expect(mocks.setPartAssistMode).toHaveBeenCalledWith("u1", "p1", "part1", "COACH");
    expect(result.done?.href).toContain("mode=COACH&chat=chat1");
  });

  it("stores which AI coached, and that it was a backup", async () => {
    mocks.runSectionCoach.mockResolvedValue({ kind: "coach", points: [], provider: "GROQ" });
    const result = await runSectionCardAction({}, runForm({ mode: "COACH" }));

    expect(result.coach).toMatchObject({ provider: "GROQ", wasBackup: true });
    expect(storedWrite()?.outcome).toMatchObject({ status: "coached", provider: "GROQ", wasBackup: true });
  });

  it("caps Coach's stored points so the card stays readable", async () => {
    mocks.runSectionCoach.mockResolvedValue({
      kind: "coach",
      points: Array.from({ length: 15 }, (_, i) => ({
        decision: "Q" + i + "?" + "x".repeat(1200), considerations: Array(14).fill("c"), justifyAgainst: "",
      })),
    });
    await runSectionCardAction({}, runForm({ mode: "COACH" }));
    const outcome = storedWrite()?.outcome;
    expect(outcome?.status).toBe("coached");
    if (outcome?.status !== "coached") return;
    expect(outcome.points).toHaveLength(12);
    expect(outcome.points[0].decision.length).toBeLessThanOrEqual(1000);
    expect(outcome.points[0].considerations).toHaveLength(12);
  });

  it("refuses Draft under coach_only with the preference sentence, writing and charging nothing", async () => {
    preference("coach_only");
    const result = await runSectionCardAction({}, runForm({ mode: "DRAFT", confirmDraft: "1", format: "paragraphs" }));

    expect(result.message).toBe(unavailableReason(DraftAssistMode.DRAFT, "preference"));
    expect(mocks.core).not.toHaveBeenCalled();
    expectNothingWrittenOrMetered();
  });

  it("refuses Draft without the in-card confirmation, writing nothing", async () => {
    const result = await runSectionCardAction({}, runForm({ mode: "DRAFT", format: "paragraphs" }));

    expect(result.message).toBe("Turn on Draft for this part before generating.");
    expect(mocks.core).not.toHaveBeenCalled();
    expectNothingWrittenOrMetered();
  });

  it("runs Draft once confirmed in the card", async () => {
    mocks.runSectionProse.mockResolvedValue({ kind: "prose", mode: "DRAFT", text: PROSE, packSourceIds: ["s1"] });
    const result = await runSectionCardAction({}, runForm({ mode: "DRAFT", confirmDraft: "1" }));

    expect(result.saved).toBe(true);
    expect(mocks.runMetered.mock.calls[0][0].waiveOnFailure).toBe(true);
    expect(storedWrite()?.outcome).toMatchObject({ status: "written", mode: "DRAFT" });
  });

  it("refuses without a research question, with the editor's sentence, writing nothing", async () => {
    mocks.readOwnedProject.mockResolvedValue({ id: "p1", researchQuestion: "" });
    const result = await runSectionCardAction({}, runForm());

    expect(result.message).toBe(RESEARCH_QUESTION_REQUIRED);
    expectNothingWrittenOrMetered();
  });

  it("refuses an unknown mode before anything", async () => {
    const result = await runSectionCardAction({}, runForm({ mode: "WHOLE_PAPER" }));

    expect(result.message).toBeDefined();
    expect(mocks.messageFindFirst).not.toHaveBeenCalled();
    expectNothingWrittenOrMetered();
  });

  it("assigns only posted sources that are among the card's picks, once each", async () => {
    await runSectionCardAction({}, runForm({ sourceId: ["s2", "other-project-source", "s2", "s9"] }));

    expect(mocks.setSourceAssignment).toHaveBeenCalledExactlyOnceWith("u1", { sectionId: "part1", sourceId: "s2", assigned: true });
  });

  it("assigns nothing when every pick was unticked", async () => {
    await runSectionCardAction({}, runForm({ sourceId: [] }));

    expect(mocks.setSourceAssignment).not.toHaveBeenCalled();
    expect(mocks.core).toHaveBeenCalledOnce();
  });

  it("returns 'That card could not be found.' for another user's message", async () => {
    mocks.requireOnboardedAppUser.mockResolvedValue({ id: "intruder", timeZone: "UTC" });
    const result = await runSectionCardAction({}, runForm());

    expect(result.message).toBe("That card could not be found.");
    expect(mocks.messageFindFirst.mock.calls[0][0].where).toMatchObject({
      id: "msg1", sessionId: "chat1", role: "ASSISTANT",
      session: { id: "chat1", userId: "intruder", researchProjectId: "p1", researchProject: { userId: "intruder" } },
    });
    expect(mocks.core).not.toHaveBeenCalled();
    expectNothingWrittenOrMetered();
  });

  it("refuses a message that holds another kind of card", async () => {
    mocks.messageFindFirst.mockResolvedValue({ id: "msg1", content: storeResearchCard({ kind: "no-sources", suggestQuery: "x" }) });
    expect((await runSectionCardAction({}, runForm())).message).toBe("That card could not be found.");
    expectNothingWrittenOrMetered();
  });

  it("refuses a stale run on a part deleted after the card was made", async () => {
    mocks.sectionFindFirst.mockResolvedValue(null);
    const result = await runSectionCardAction({}, runForm());

    expect(result.message).toBe("That section could not be found.");
    expect(mocks.core).not.toHaveBeenCalled();
    expectNothingWrittenOrMetered();
  });

  it.each([
    ["a chapter", partRow({ parentId: null })],
    ["a part of another project", partRow({ projectId: "p2" })],
  ])("refuses a card whose part is now %s", async (_label, row) => {
    mocks.sectionFindFirst.mockResolvedValue(row);
    expect((await runSectionCardAction({}, runForm())).message).toBe("That section could not be found.");
    expectNothingWrittenOrMetered();
  });

  it("refuses a card whose part was never chosen", async () => {
    storedCard = baseCard({ sectionId: null, candidateIds: ["part1", "part2"] });
    expect((await runSectionCardAction({}, runForm())).message).toBe("That section could not be found.");
    expect(mocks.sectionFindFirst).not.toHaveBeenCalled();
    expectNothingWrittenOrMetered();
  });

  it("refuses a format the part does not offer before anything is written", async () => {
    const result = await runSectionCardAction({}, runForm({ format: "funnel" }));

    expect(result.message).toBe("That format is not available for this part.");
    expectNothingWrittenOrMetered();
  });

  it("does not save a format or beneficiaries that are already stored", async () => {
    mocks.sectionFindFirst.mockResolvedValue(partRow({ format: "per-beneficiary", formatOptions: { beneficiaries: ["Teachers"] } }));
    mocks.readDraftSection.mockResolvedValue({
      ...draftSection(), format: { key: "per-beneficiary", needsBeneficiaries: true }, beneficiaries: ["Teachers"],
    });
    await runSectionCardAction({}, runForm({ format: "per-beneficiary", setBeneficiaries: "1", beneficiary: ["Teachers"] }));

    expect(mocks.setPartFormat).not.toHaveBeenCalled();
    expect(mocks.core).toHaveBeenCalledOnce();
  });

  it("a Coach run posting the saved Per beneficiary groups saves nothing", async () => {
    mocks.sectionFindFirst.mockResolvedValue(partRow({ format: "per-beneficiary", formatOptions: { beneficiaries: ["Teachers", "Parents"] } }));
    await runSectionCardAction({}, runForm({ mode: "COACH", format: "per-beneficiary", setBeneficiaries: "1", beneficiary: ["Teachers", "Parents"] }));

    expect(mocks.setPartFormat).not.toHaveBeenCalled();
    expect(mocks.core).toHaveBeenCalledOnce();
  });

  it("refuses when the format cannot be saved, before the core runs", async () => {
    mocks.setPartFormat.mockResolvedValue(false);
    const result = await runSectionCardAction({}, runForm({ format: "paragraphs" }));

    expect(result.message).toBe("That format is not available for this part.");
    expect(mocks.setPartFormat).toHaveBeenCalledOnce();
    expect(mocks.core).not.toHaveBeenCalled();
    expect(mocks.runMetered).not.toHaveBeenCalled();
    expect(mocks.messageUpdateMany).not.toHaveBeenCalled();
    expect(mocks.setPartAssistMode).not.toHaveBeenCalled();
  });

  it("saves changed beneficiaries with the format", async () => {
    mocks.sectionFindFirst.mockResolvedValue(partRow({ format: "per-beneficiary", formatOptions: { beneficiaries: ["Teachers"] } }));
    await runSectionCardAction({}, runForm({ format: "per-beneficiary", setBeneficiaries: "1", beneficiary: ["Teachers", "Parents"] }));

    expect(mocks.setPartFormat).toHaveBeenCalledExactlyOnceWith("u1", "part1", {
      format: "per-beneficiary", beneficiaries: ["Teachers", "Parents"],
    });
  });

  it("passes a higher server price back unchanged and stores no outcome", async () => {
    const result = await runSectionCardAction({}, runForm({ quotedCredits: "41" }));

    expect(result).toEqual({ updatedQuote: { sectionId: "part1", mode: "STRUCTURE", credits: 42 } });
    expect(mocks.runMetered).not.toHaveBeenCalled();
    expect(mocks.messageUpdateMany).not.toHaveBeenCalled();
    expect(mocks.setPartAssistMode).not.toHaveBeenCalled();
  });

  it("keeps assignments when the core refuses after them, and stores no outcome", async () => {
    mocks.assembleSectionPack.mockResolvedValue({ ...sectionPack, packed: [], sourceIds: [] });
    const result = await runSectionCardAction({}, runForm());

    expect(result.message).toBe(unavailableReason(DraftAssistMode.STRUCTURE, "no-sources"));
    expect(mocks.setSourceAssignment).toHaveBeenCalledTimes(2);
    expect(mocks.runMetered).not.toHaveBeenCalled();
    expect(mocks.messageUpdateMany).not.toHaveBeenCalled();
    expect(result.done).toBeUndefined();
  });
});

describe("a card whose missing part now exists", () => {
  const missingPart = { slot: "significance", title: "Significance of the Study", chapterSlot: "introduction" };
  beforeEach(() => {
    storedCard = baseCard({ sectionId: null, missingPart });
    mocks.sectionFindMany.mockResolvedValue([{ id: "part1", slot: "significance", title: "Significance of the Study", parent: { slot: "introduction" } }]);
  });

  it("runs on that part, found by slot, and pins the card to it with the outcome", async () => {
    const result = await runSectionCardAction({}, runForm());
    expect(result.done).toBeDefined();
    expect(mocks.core).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ sectionId: "part1" }));
    expect(mocks.sectionFindMany.mock.calls[0][0].where).toMatchObject({ userId: "u1", projectId: "p1", parentId: { not: null } });
    expect(storedWrite()).toMatchObject({ sectionId: "part1", missingPart: null, outcome: { status: "written", sectionId: "part1" } });
  });

  it("refuses when the part still does not exist, writing nothing", async () => {
    mocks.sectionFindMany.mockResolvedValue([]);
    expect((await runSectionCardAction({}, runForm())).message).toBe("That section could not be found.");
    expectNothingWrittenOrMetered();
  });
});

describe("addSectionCardPartAction", () => {
  const missingPart = { slot: "significance", title: "Significance of the Study", chapterSlot: "introduction" };
  const addForm = (chapterId = "ch1") => targetForm("", { chapterId });
  beforeEach(() => {
    storedCard = baseCard({ sectionId: null, missingPart });
    mocks.sectionFindMany.mockResolvedValue([]);
    mocks.sectionFindFirst.mockImplementation(async ({ where }: { where: { id: string; userId: string } }) =>
      where.userId !== "u1" ? null
        : where.id === "ch1" ? { id: "ch1", projectId: "p1", parentId: null, slot: "introduction" }
          : where.id === "ch2" ? { id: "ch2", projectId: "p1", parentId: null, slot: "opening" }
            : where.id === "new-part" ? partRow({ id: "new-part" }) : null);
    mocks.addPart.mockResolvedValue({ saved: true, createdSectionId: "new-part" });
  });

  it("points the card at the part when the project already has it, and never adds a second one", async () => {
    mocks.sectionFindMany.mockResolvedValue([{ id: "part1", slot: "significance", title: "Significance of the Study", parent: { slot: "introduction" } }]);
    mocks.sectionFindFirst.mockImplementation(async ({ where }: { where: { id: string } }) => (where.id === "part1" ? partRow() : null));
    const result = await addSectionCardPartAction({}, addForm());
    expect(result.saved).toBe(true);
    expect(mocks.addPart).not.toHaveBeenCalled();
    expect(storedWrite()).toMatchObject({ sectionId: "part1", missingPart: null, candidateIds: [] });
  });

  it("adds the template part to its own chapter by slot, then points the card at it", async () => {
    const result = await addSectionCardPartAction({}, addForm("ch1"));
    expect(result.saved).toBe(true);
    expect(Object.fromEntries(mocks.addPart.mock.calls[0][1] as FormData)).toEqual({ projectId: "p1", chapterId: "ch1", slot: "significance" });
    expect(storedWrite()).toMatchObject({ sectionId: "new-part", missingPart: null });
  });

  it("adds the part by its title to another chapter when the template's chapter is gone", async () => {
    await addSectionCardPartAction({}, addForm("ch2"));
    expect(Object.fromEntries(mocks.addPart.mock.calls[0][1] as FormData)).toEqual({ projectId: "p1", chapterId: "ch2", title: "Significance of the Study" });
  });

  it("says why when the part cannot be added, and writes nothing to the card", async () => {
    mocks.addPart.mockResolvedValue({ message: "A chapter holds up to 12 parts. Delete one before adding another." });
    const result = await addSectionCardPartAction({}, addForm());
    expect(result.message).toBe("A chapter holds up to 12 parts. Delete one before adding another.");
    expect(mocks.messageUpdateMany).not.toHaveBeenCalled();
  });

  it("refuses a chapter that is not this user's or not a chapter, and a card with no missing part", async () => {
    expect((await addSectionCardPartAction({}, addForm("nope"))).message).toBe("That chapter could not be found.");
    storedCard = baseCard({ sectionId: "part1" });
    expect((await addSectionCardPartAction({}, addForm())).message).toBe("That card could not be found.");
    mocks.requireOnboardedAppUser.mockResolvedValue({ id: "intruder", timeZone: "UTC" });
    storedCard = baseCard({ sectionId: null, missingPart });
    expect((await addSectionCardPartAction({}, addForm())).message).toBe("That card could not be found.");
    expect(mocks.addPart).not.toHaveBeenCalled();
    expect(mocks.messageUpdateMany).not.toHaveBeenCalled();
  });
});

describe("setSectionCardTargetAction", () => {
  beforeEach(() => {
    storedCard = baseCard({ sectionId: null, candidateIds: ["part1", "part2"], missingPart: { slot: "significance", title: "Significance", chapterSlot: "introduction" } });
  });

  it("stores the chosen part and clears the choices, for free", async () => {
    const result = await setSectionCardTargetAction({}, targetForm("part1"));

    expect(result.saved).toBe(true);
    expect(storedWrite()).toMatchObject({ sectionId: "part1", candidateIds: [], missingPart: null, pickedSourceIds: ["s1", "s2"] });
    expect(mocks.runMetered).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/research/p1");
  });

  it("retargeting clears the request's format and any outcome, which belonged to the old part", async () => {
    storedCard = baseCard({
      sectionId: "part2", format: "per-beneficiary",
      outcome: { status: "written", mode: "STRUCTURE", sectionId: "part2", at: "2026-12-07T00:00:00.000Z" },
    });
    const result = await setSectionCardTargetAction({}, targetForm("part1"));

    expect(result.saved).toBe(true);
    expect(storedWrite()).toMatchObject({ sectionId: "part1", format: null, outcome: null, pickedSourceIds: ["s1", "s2"] });
  });

  it.each([
    ["a chapter", partRow({ id: "ch1", parentId: null })],
    ["another project's part", partRow({ projectId: "p2" })],
  ])("refuses %s", async (_label, row) => {
    mocks.sectionFindFirst.mockResolvedValue(row);
    const result = await setSectionCardTargetAction({}, targetForm("x"));

    expect(result.message).toBe("That section could not be found.");
    expect(mocks.messageUpdateMany).not.toHaveBeenCalled();
  });

  it("refuses a part that does not exist", async () => {
    mocks.sectionFindFirst.mockResolvedValue(null);
    expect((await setSectionCardTargetAction({}, targetForm("gone"))).message).toBe("That section could not be found.");
    expect(mocks.messageUpdateMany).not.toHaveBeenCalled();
  });

  it("refuses another user's card", async () => {
    mocks.requireOnboardedAppUser.mockResolvedValue({ id: "intruder", timeZone: "UTC" });
    expect((await setSectionCardTargetAction({}, targetForm("part1"))).message).toBe("That card could not be found.");
    expect(mocks.messageUpdateMany).not.toHaveBeenCalled();
  });
});
