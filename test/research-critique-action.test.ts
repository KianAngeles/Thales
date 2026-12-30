import { beforeEach, describe, expect, it, vi } from "vitest";
import { DraftAssistMode, UsageFeature } from "@prisma/client";

// actions/critique.ts — critique at the public edge (R5-6).
//
// - Available in every assist mode, coach_only included: it is the one thing a
//   student on the strictest setting still gets, so it is not generation and
//   does not pass through the mode gate.
// - Disabled when the student has written nothing: critique nothing, report
//   nothing, spend nothing — refused before anything is metered.
// - Metered as RESEARCH_WRITING.
// - Writes nothing. The writers are spies, and `prisma` throws on any access,
//   so a critique that wrote — through the writer or around it — fails here.
//   With no write, the D12 high-water mark cannot move: critique puts no text
//   into the paper, for the reason Coach does not.

const mocks = vi.hoisted(() => ({
  revalidatePath: vi.fn(),
  requireOnboardedAppUser: vi.fn(),
  isAnyChatProviderConfigured: vi.fn(),
  readOwnedProject: vi.fn(),
  readPreferences: vi.fn(),
  assembleSectionPack: vi.fn(),
  listSources: vi.fn(),
  readDraftSection: vi.fn(),
  writeGeneratedProse: vi.fn(),
  setSectionAssistMode: vi.fn(),
  runSectionCritique: vi.fn(),
  critiqueRequestSize: vi.fn(),
  estimatePromptGeneration: vi.fn(),
  runMetered: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/src/lib/db/client", () => ({
  prisma: new Proxy(
    {},
    {
      get(_target, property) {
        throw new Error(`critique touched the database: prisma.${String(property)}`);
      },
    },
  ),
}));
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
}));
vi.mock("@/src/features/research/server/sources", () => ({
  listSources: mocks.listSources,
}));
vi.mock("@/src/features/research/server/section-draft", () => ({
  readDraftSection: mocks.readDraftSection,
  writeGeneratedProse: mocks.writeGeneratedProse,
  setSectionAssistMode: mocks.setSectionAssistMode,
}));
vi.mock("@/src/features/research/server/critique", () => ({
  runSectionCritique: mocks.runSectionCritique,
  critiqueRequestSize: mocks.critiqueRequestSize,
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

import { critiqueSectionAction } from "@/src/features/research/actions/critique";
import { BareCitationError } from "@/src/features/research/server/citation-validation";

const STUDENT_TEXT = "Screen time harms attention [@s1]. It might perhaps matter.";

const emptyPack = {
  packed: [],
  excluded: [],
  pack: { byIndex: new Map(), allowed: new Set() },
  rows: [],
  sourceIds: [],
  assignedCount: 0,
};

const report = {
  kind: "critique",
  findings: [
    { kind: "hedging", paragraph: 1, quote: "It might perhaps matter.", note: "Two qualifiers in a row." },
  ],
  provider: "GEMINI",
  model: "gemini-test",
};

function section(studentContent: string) {
  return {
    id: "sec1",
    projectId: "p1",
    title: "Introduction",
    slot: "introduction",
    wordTarget: 1200,
    brief: null,
    // The strictest mode, on the strictest preference below.
    assistMode: DraftAssistMode.COACH,
    studentContent,
  };
}

function form() {
  const data = new FormData();
  data.set("projectId", "p1");
  data.set("sectionId", "sec1");
  data.set("quotedCredits", "33");
  return data;
}

beforeEach(() => {
  mocks.requireOnboardedAppUser.mockResolvedValue({ id: "u1", timeZone: "UTC" });
  mocks.isAnyChatProviderConfigured.mockReturnValue(true);
  mocks.readOwnedProject.mockResolvedValue({
    id: "p1",
    researchQuestion: "How does screen time relate to attention?",
    field: null,
    level: "UNDERGRADUATE",
    paperType: "THESIS",
  });
  mocks.readPreferences.mockResolvedValue({
    researchDraftMode: "coach_only",
    preferredProvider: "GEMINI",
  });
  mocks.assembleSectionPack.mockResolvedValue(emptyPack);
  mocks.listSources.mockResolvedValue([{ id: "s1" }, { id: "s2" }]);
  mocks.readDraftSection.mockResolvedValue(section(STUDENT_TEXT));
  mocks.critiqueRequestSize.mockReturnValue({ promptChars: 5000, maxOutputTokens: 2048 });
  mocks.estimatePromptGeneration.mockReturnValue({ credits: 33 });
  mocks.runMetered.mockImplementation(async (_input, work: () => Promise<unknown>) => ({
    value: await work(),
    usage: {},
  }));
  mocks.runSectionCritique.mockResolvedValue(report);
});

describe("who gets critique", () => {
  it("a student on coach_only, in Coach mode, with no sources — it is not gated", async () => {
    const result = await critiqueSectionAction({}, form());

    expect(result.findings).toEqual(report.findings);
    expect(mocks.runSectionCritique).toHaveBeenCalledTimes(1);
  });

  it("only for a section that is theirs, in this project", async () => {
    mocks.readDraftSection.mockResolvedValueOnce(null);

    const result = await critiqueSectionAction({}, form());

    expect(result.message).toMatch(/could not be found/);
    expect(mocks.readDraftSection).toHaveBeenCalledWith("u1", "p1", "sec1");
    expect(mocks.runMetered).not.toHaveBeenCalled();
  });
});

describe("an empty section", () => {
  it.each(["", "   \n\n  "])(
    "is refused before anything is metered: critique nothing, spend nothing (%j)",
    async (studentContent) => {
      mocks.readDraftSection.mockResolvedValueOnce(section(studentContent));

      const result = await critiqueSectionAction({}, form());

      expect(result.message).toMatch(/Write something/);
      expect(mocks.runMetered).not.toHaveBeenCalled();
      expect(mocks.runSectionCritique).not.toHaveBeenCalled();
      expect(mocks.assembleSectionPack).not.toHaveBeenCalled();
    },
  );
});

describe("a critique run", () => {
  it("returns the exact reviewed snapshot, provider, and source coverage for the UI", async () => {
    mocks.readDraftSection.mockResolvedValueOnce(section(`  ${STUDENT_TEXT}\n`));
    const result = await critiqueSectionAction({}, form());
    expect(result.reviewedText).toBe(`  ${STUDENT_TEXT}\n`);
    expect(result.provider).toBe("GEMINI");
    expect(result.model).toBe("gemini-test");
    expect(result.sourceCount).toBe(0);
  });

  it("refuses an unseen save from another tab before reserving credits", async () => {
    const data = form();
    data.set("expectedText", "An older version.");
    const result = await critiqueSectionAction({}, data);
    expect(result.message).toMatch(/saved elsewhere/);
    expect(mocks.runMetered).not.toHaveBeenCalled();
    expect(mocks.assembleSectionPack).not.toHaveBeenCalled();
  });

  it("accepts the editor's exact saved version without normalizing it", async () => {
    const data = form();
    data.set("expectedText", STUDENT_TEXT);
    expect((await critiqueSectionAction({}, data)).findings).toEqual(report.findings);
  });

  it("names assigned sources skipped from the pack, with their reasons", async () => {
    const excluded = [{ id: "s2", title: "Unread paper", reason: "No source card yet" }];
    mocks.assembleSectionPack.mockResolvedValueOnce({ ...emptyPack, packed: [{ id: "s1" }], excluded });
    const result = await critiqueSectionAction({}, form());
    expect(result.sourceCount).toBe(1);
    expect(result.excludedSources).toEqual(excluded);
  });

  it("is metered as RESEARCH_WRITING, sized from its prompt", async () => {
    await critiqueSectionAction({}, form());

    expect(mocks.estimatePromptGeneration).toHaveBeenCalledWith({
      promptChars: 5000,
      maxOutputTokens: 2048,
    });
    expect(mocks.runMetered).toHaveBeenCalledWith(
      {
        userId: "u1",
        timeZone: "UTC",
        startedAt: expect.any(Number),
        feature: UsageFeature.RESEARCH_WRITING,
        estimate: { credits: 33 },
        storeChargedCredits: true,
        waiveOnFailure: true,
      },
      expect.any(Function),
    );
  });

  it("reads the student's own text against the section's pack and the project's sources", async () => {
    await critiqueSectionAction({}, form());

    const input = mocks.runSectionCritique.mock.calls[0][0];

    expect(input.studentText).toBe(STUDENT_TEXT);
    expect(input.sectionPack).toBe(emptyPack);
    expect([...input.projectSourceIds]).toEqual(["s1", "s2"]);
    expect(mocks.assembleSectionPack).toHaveBeenCalledWith("u1", "p1", "sec1");
  });

  it("writes nothing, so the high-water mark cannot move", async () => {
    // `prisma` throws on any access, so a write around the writer would have
    // failed this action; the writers are spies for the write through them.
    const result = await critiqueSectionAction({}, form());

    expect(result.message).toBeUndefined();
    expect(mocks.writeGeneratedProse).not.toHaveBeenCalled();
    expect(mocks.setSectionAssistMode).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("fails honestly, with nothing changed, when a note names a source", async () => {
    mocks.runSectionCritique.mockRejectedValueOnce(new BareCitationError(["Lee (2018)"]));

    const result = await critiqueSectionAction({}, form());

    expect(result.message).toMatch(/by name/);
    expect(result.message).toMatch(/Nothing in your section changed/);
    expect(mocks.writeGeneratedProse).not.toHaveBeenCalled();
  });
});
