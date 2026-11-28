import { beforeEach, describe, expect, it, vi } from "vitest";
import { DraftAssistMode } from "@prisma/client";

// server/draft-assist.ts — what the assist-mode picker shows for one section
// (R5-9).
//
// - It reads the section, the preference and the section's own pack the way
//   the server gate does, owner- and project-scoped, and lets R5-2's
//   `offeredModes` decide what is offered. Nothing here re-derives the rule.
// - The cost a student is shown before a generation is the hold the meter
//   takes for it. Not a nearby number: the action and the picker price the
//   same input with the same function, and this checks it end to end with the
//   real prompt builders and the real estimator.

const mocks = vi.hoisted(() => ({
  revalidatePath: vi.fn(),
  requireOnboardedAppUser: vi.fn(),
  isAnyChatProviderConfigured: vi.fn(),
  readOwnedProject: vi.fn(),
  readPreferences: vi.fn(),
  assembleSectionPack: vi.fn(),
  readDraftSection: vi.fn(),
  writeGeneratedProse: vi.fn(),
  runMetered: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/src/lib/db/client", () => ({ prisma: {} }));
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
vi.mock("@/src/features/research/server/source-pack", async () => {
  const actual = await vi.importActual<
    typeof import("@/src/features/research/server/source-pack")
  >("@/src/features/research/server/source-pack");

  return { ...actual, assembleSectionPack: mocks.assembleSectionPack };
});
vi.mock("@/src/features/research/server/section-draft", () => ({
  readDraftSection: mocks.readDraftSection,
  writeGeneratedProse: mocks.writeGeneratedProse,
}));
vi.mock("@/src/lib/ai/providers/index", () => ({
  completeStructured: vi.fn(),
  getGroqProvider: () => null,
  getOpenRouterProvider: () => null,
}));
vi.mock("@/src/lib/ai/gemini/client", () => ({
  isGeminiConfigured: () => true,
  geminiResearchModel: "gemini-test",
}));
vi.mock("@/src/features/usage/server/meter", async () => {
  const actual = await vi.importActual<
    typeof import("@/src/features/usage/server/meter")
  >("@/src/features/usage/server/meter");

  return { ...actual, runMetered: mocks.runMetered };
});

import { readSectionAssist } from "@/src/features/research/server/draft-assist";
import { generateSectionDraftAction } from "@/src/features/research/actions/draft";
import { issueDraftConfirmation } from "@/src/features/research/server/draft-confirmation";
import { buildSourcePack } from "@/src/features/research/server/citation-validation";

const project = {
  id: "p1",
  researchQuestion: "How does adolescent screen time relate to attention?",
  field: "Developmental psychology",
  level: "UNDERGRADUATE",
  paperType: "THESIS",
};

const packed = [1, 2, 3].map((index) => ({
  index,
  id: `s${index}`,
  title: `Paper ${index}`,
  text: `Findings:\n- ${"Device-logged screen time predicts weaker sustained attention. ".repeat(12)}`,
}));

const sectionPack = {
  packed,
  excluded: [],
  pack: buildSourcePack(packed),
  rows: [],
  sourceIds: ["s1", "s2", "s3"],
  assignedCount: 3,
};

const emptyPack = { ...sectionPack, packed: [], pack: buildSourcePack([]), sourceIds: [], assignedCount: 0 };

function section(assistMode: DraftAssistMode) {
  return {
    id: "sec1",
    projectId: "p1",
    title: "Review of Related Literature",
    slot: "rrl",
    wordTarget: 3000,
    brief: null,
    assistMode,
    studentContent: "Most of the argument is about measurement. ".repeat(40),
  };
}

function form(mode: DraftAssistMode, quotedCredits: number) {
  const data = new FormData();
  data.set("projectId", "p1");
  data.set("sectionId", "sec1");
  data.set("mode", mode);
  data.set("quotedCredits", String(quotedCredits));
  if (mode === "DRAFT") data.set("draftConfirmation", issueDraftConfirmation("u1", "p1", "sec1"));
  return data;
}

beforeEach(() => {
  mocks.requireOnboardedAppUser.mockResolvedValue({ id: "u1", timeZone: "UTC" });
  mocks.isAnyChatProviderConfigured.mockReturnValue(true);
  mocks.readOwnedProject.mockResolvedValue(project);
  mocks.readPreferences.mockResolvedValue({
    researchDraftMode: "up_to_draft",
    preferredProvider: "GEMINI",
  });
  mocks.assembleSectionPack.mockResolvedValue(sectionPack);
  mocks.readDraftSection.mockResolvedValue(section(DraftAssistMode.COACH));
  // Captured, never run: the hold is what is being compared.
  mocks.runMetered.mockRejectedValue(new Error("not run in this test"));
});

describe("the cost shown before a generation", () => {
  // Same section targets, source cards, saved text and modeled Gemini
  // charges as the audit. Allow up to 45% headroom for a single response.
  describe.each([
    { wordTarget: 300, sourceCount: 1, savedWords: 0, typical: { COACH: 27, STRUCTURE: 24, DRAFT: 24 } },
    { wordTarget: 1_000, sourceCount: 2, savedWords: 150, typical: { COACH: 37, STRUCTURE: 35, DRAFT: 67 } },
    { wordTarget: 3_000, sourceCount: 3, savedWords: 300, typical: { COACH: 48, STRUCTURE: 51, DRAFT: 184 } },
  ])("a $wordTarget-word section with $sourceCount sources", ({ wordTarget, sourceCount, savedWords, typical }) => {
    it.each(Object.values(DraftAssistMode))("shows and holds the same %s maximum, near typical use", async (mode) => {
      const sources = packed.slice(0, sourceCount);
      mocks.assembleSectionPack.mockResolvedValue({
        ...sectionPack,
        packed: sources,
        pack: buildSourcePack(sources),
        sourceIds: sources.map(({ id }) => id),
        assignedCount: sourceCount,
      });
      mocks.readDraftSection.mockResolvedValue({
        ...section(mode),
        wordTarget,
        studentContent: "The argument considers how the studies measure attention. ".repeat(savedWords / 8).trim(),
      });

      const assist = await readSectionAssist("u1", project, "sec1");
      const shown = assist?.holds[mode] ?? 0;
      await generateSectionDraftAction({}, form(mode, shown));

      const held = mocks.runMetered.mock.calls[0][0].estimate.credits;
      expect(held).toBe(shown);
      expect(held).toBeGreaterThan(typical[mode]);
      expect(held).toBeLessThanOrEqual(typical[mode] * 1.45);
    });
  });

  it("prices each mode differently, as their requests differ", async () => {
    const assist = await readSectionAssist("u1", project, "sec1");

    const { COACH, STRUCTURE, DRAFT } = assist?.holds ?? {};

    expect(new Set([COACH, STRUCTURE, DRAFT]).size).toBe(3);
    expect(DRAFT).toBeGreaterThan(STRUCTURE ?? Infinity);
  });

  it("has no price for a mode the preference does not offer", async () => {
    mocks.readPreferences.mockResolvedValue({
      researchDraftMode: "up_to_structure",
      preferredProvider: "GEMINI",
    });

    const assist = await readSectionAssist("u1", project, "sec1");

    expect(assist?.holds.DRAFT).toBeUndefined();
    expect(assist?.holds.STRUCTURE).toBeGreaterThan(0);
  });
});

describe("what the picker is offered", () => {
  it("is R5-2's rule: a mode the preference excludes is absent", async () => {
    mocks.readPreferences.mockResolvedValue({
      researchDraftMode: "coach_only",
      preferredProvider: "GEMINI",
    });

    expect((await readSectionAssist("u1", project, "sec1"))?.offered).toEqual([
      { mode: DraftAssistMode.COACH, available: true },
    ]);
  });

  it("is R5-2's rule: a mode the sources rule out is present, disabled, with why", async () => {
    mocks.assembleSectionPack.mockResolvedValue(emptyPack);

    expect((await readSectionAssist("u1", project, "sec1"))?.offered).toEqual([
      { mode: DraftAssistMode.COACH, available: true },
      { mode: DraftAssistMode.STRUCTURE, available: false, reason: "no-sources" },
      { mode: DraftAssistMode.DRAFT, available: false, reason: "no-sources" },
    ]);
  });

  it("leaves a previously stored Draft mode out of the picker data", async () => {
    mocks.readDraftSection.mockResolvedValue(section(DraftAssistMode.DRAFT));

    const assist = await readSectionAssist("u1", project, "sec1");
    expect(assist).toBeTruthy();
    expect(assist).not.toHaveProperty("assistMode");
  });

  it("is read for the caller's own section in this project", async () => {
    await readSectionAssist("u1", project, "sec1");

    expect(mocks.readDraftSection).toHaveBeenCalledWith("u1", "p1", "sec1");
    expect(mocks.assembleSectionPack).toHaveBeenCalledWith("u1", "p1", "sec1");
    expect(mocks.readPreferences).toHaveBeenCalledWith("u1");
  });

  it("is nothing at all for a section that is not theirs", async () => {
    mocks.readDraftSection.mockResolvedValue(null);

    expect(await readSectionAssist("u1", project, "someone-elses")).toBeNull();
    expect(mocks.assembleSectionPack).not.toHaveBeenCalled();
  });

  it("says when there is no research question to write about", async () => {
    const assist = await readSectionAssist(
      "u1",
      { ...project, researchQuestion: null },
      "sec1",
    );

    expect(assist?.hasResearchQuestion).toBe(false);
  });
});
