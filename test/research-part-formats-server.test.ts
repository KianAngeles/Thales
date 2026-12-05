import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSectionStore } from "./support/fake-section-store";
import { groupOutline, outlineBlocksAreValid } from "@/src/features/research/domain/outline-tree";

// Choosing a part's format, on the server (research piece 2b, Task 2).
//
// Behaviour tests over the in-memory store from piece 2a
// (test/support/fake-section-store.ts): a format is saved only when it is one
// of the part's own formats, never on a chapter, never on someone else's part;
// and Per beneficiary with nobody picked refuses Structure and Draft with the
// sentence the picker shows, before anything is metered, while Coach runs.

const store = vi.hoisted(() => ({ current: null as ReturnType<typeof createSectionStore> | null }));
const mocks = vi.hoisted(() => ({
  runMetered: vi.fn(),
  completeStructured: vi.fn(),
  generateGeminiResearchJson: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("@/src/lib/db/client", () => ({
  get prisma() {
    return store.current!.prisma;
  },
}));
vi.mock("@/src/lib/ai/providers/index", () => ({
  completeStructured: mocks.completeStructured,
  getGroqProvider: () => null,
  getOpenRouterProvider: () => null,
}));
vi.mock("@/src/lib/ai/gemini/client", () => ({ isGeminiConfigured: () => true, geminiResearchModel: "gemini-test" }));
vi.mock("@/src/lib/ai/gemini/research", () => ({ generateGeminiResearchJson: mocks.generateGeminiResearchJson }));
vi.mock("@/src/server/auth/session", () => ({
  requireOnboardedAppUser: async () => ({ id: "u1", timeZone: "UTC" }),
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/src/features/study-partner/server/chain", () => ({ isAnyChatProviderConfigured: () => true }));
vi.mock("@/src/features/usage/server/meter", () => ({ runMetered: mocks.runMetered, isUsageLimitError: () => false }));
vi.mock("@/src/features/settings/server/read", () => ({
  readPreferences: async () => ({ researchDraftMode: "up_to_draft", preferredProvider: "auto" }),
}));
vi.mock("@/src/features/research/server/projects", () => ({
  readOwnedProject: async (userId: string, projectId: string) =>
    store.current!.state.projects.find((p) => p.id === projectId && p.userId === userId) ?? null,
}));
vi.mock("@/src/features/research/server/source-pack", () => ({
  assembleSectionPack: async () => ({ packed: [{ id: "s1", index: 1 }], pack: {}, sourceIds: ["s1"], excluded: [] }),
  assembleSourcePack: async () => ({ packed: [], pack: {}, sourceIds: [], excluded: [] }),
  checkPackFits: () => null,
  packTooLargeChainError: vi.fn(),
  packTooLargeError: vi.fn(),
  renderPack: () => "",
}));
vi.mock("@/src/features/research/server/sources", () => ({ listSources: async () => [] }));

import { setPartFormat } from "@/src/features/research/server/sections";
import { generateSectionDraftAction, setPartFormatAction } from "@/src/features/research/actions/draft";

const userId = "u1";
const projectId = "p1";

function db() {
  return store.current!;
}

const row = (id: string) => db().state.sections.find((section) => section.id === id)!;

beforeEach(() => {
  store.current = createSectionStore();
  db().addProject({ id: projectId, userId, template: "FIVE_CHAPTER", researchQuestion: "Does screen time affect attention?" });
  db().addProject({ id: "p2", userId: "u2", template: "FIVE_CHAPTER" });
  db().addSection({ id: "A", projectId, userId, order: 0, slot: "introduction", title: "The Problem and Its Setting" });
  db().addSection({ id: "sig", projectId, userId, order: 1, parentId: "A", slot: "significance", title: "Significance of the Study", studentContent: "Mine." });
  db().addSection({ id: "loc", projectId, userId, order: 2, parentId: "A", slot: "locale", title: "Locale of the Study" });
  db().addSection({ id: "X", projectId: "p2", userId: "u2", order: 0, slot: "introduction", title: "Theirs" });
  db().addSection({ id: "xsig", projectId: "p2", userId: "u2", order: 1, parentId: "X", slot: "significance", title: "Theirs" });
  vi.clearAllMocks();
});

describe("setPartFormat", () => {
  it("saves a valid format and refuses one from another slot or on a chapter", async () => {
    expect(await setPartFormat(userId, "sig", { format: "paragraphs" })).toBe(true);
    expect(row("sig").format).toBe("paragraphs");
    expect(await setPartFormat(userId, "sig", { format: "funnel" })).toBe(false);
    expect(await setPartFormat(userId, "A", { format: "paragraphs" })).toBe(false);
    expect(await setPartFormat(userId, "loc", { format: "paragraphs" })).toBe(false);
    expect(row("sig").format).toBe("paragraphs");
    expect(row("A").format).toBeNull();
  });

  it("refuses someone else's part", async () => {
    expect(await setPartFormat(userId, "xsig", { format: "paragraphs" })).toBe(false);
    expect(row("xsig").format).toBeNull();
  });

  it("stores cleaned beneficiaries with Per beneficiary", async () => {
    expect(await setPartFormat(userId, "sig", {
      format: "per-beneficiary", beneficiaries: [" Students ", "students", "", "Teachers"],
    })).toBe(true);
    expect(row("sig").formatOptions).toEqual({ beneficiaries: ["Students", "Teachers"] });
  });

  it("keeps the beneficiaries when only the format changes, and never touches the student's text", async () => {
    await setPartFormat(userId, "sig", { format: "per-beneficiary", beneficiaries: ["Parents"] });
    await setPartFormat(userId, "sig", { format: "paragraphs" });

    expect(row("sig").formatOptions).toEqual({ beneficiaries: ["Parents"] });
    expect(row("sig").studentContent).toBe("Mine.");
    expect(row("sig").aiContent).toBe("");
  });
});

function form(fields: Record<string, string | string[]>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    for (const entry of [value].flat()) data.append(key, entry);
  }
  return data;
}

describe("setPartFormatAction", () => {
  it("saves the format and the beneficiaries posted with it", async () => {
    const result = await setPartFormatAction({}, form({
      projectId, sectionId: "sig", format: "per-beneficiary", setBeneficiaries: "1", beneficiary: ["Students", "Teachers"],
    }));

    expect(result).toEqual({ saved: true });
    expect(row("sig").format).toBe("per-beneficiary");
    expect(row("sig").formatOptions).toEqual({ beneficiaries: ["Students", "Teachers"] });
  });

  it("says so when the format is not the part's", async () => {
    const result = await setPartFormatAction({}, form({ projectId, sectionId: "loc", format: "paragraphs" }));

    expect(result.message).toBe("That format is not available for this part.");
    expect(row("loc").format).toBeNull();
  });
});

describe("Per beneficiary with nobody picked", () => {
  it("refuses Structure and Draft with the picker's sentence, before anything is metered", async () => {
    for (const mode of ["STRUCTURE", "DRAFT"]) {
      const result = await generateSectionDraftAction({}, form({ projectId, sectionId: "sig", mode, quotedCredits: "999" }));
      expect(result.message).toBe("Pick at least one beneficiary first.");
    }
    expect(mocks.runMetered).not.toHaveBeenCalled();
  });

  it("still lets Coach run", async () => {
    mocks.runMetered.mockResolvedValue({ value: { points: [] } });
    const result = await generateSectionDraftAction({}, form({ projectId, sectionId: "sig", mode: "COACH", quotedCredits: "999" }));

    expect(result.message).toBeUndefined();
    expect(mocks.runMetered).toHaveBeenCalledTimes(1);
  });

  it("lets Structure through once a beneficiary is picked, or under Paragraphs", async () => {
    mocks.runMetered.mockRejectedValue(new Error("stop here"));
    await setPartFormat(userId, "sig", { format: "per-beneficiary", beneficiaries: ["Students"] });
    const picked = await generateSectionDraftAction({}, form({ projectId, sectionId: "sig", mode: "STRUCTURE", quotedCredits: "999" }));
    await setPartFormat(userId, "sig", { format: "paragraphs", beneficiaries: [] });
    const paragraphs = await generateSectionDraftAction({}, form({ projectId, sectionId: "sig", mode: "STRUCTURE", quotedCredits: "999" }));

    // Both got past the gate to the meter (which this test stops).
    expect(picked.message).not.toBe("Pick at least one beneficiary first.");
    expect(paragraphs.message).not.toBe("Pick at least one beneficiary first.");
    expect(mocks.runMetered).toHaveBeenCalledTimes(2);
  });
});
