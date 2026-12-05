import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSectionStore } from "./support/fake-section-store";
import { groupOutline, outlineBlocksAreValid } from "@/src/features/research/domain/outline-tree";

// Chapters hold parts; writes go to parts only (research piece 2a, Task 3).
//
// Behaviour tests over an in-memory store that keeps the database's rules
// (unique order per project, Restrict on a chapter with parts, rollback of a
// failed batch) — see test/support/fake-section-store.ts. Ownership-shaped
// `where` assertions stay in research-sections.test.ts.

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
vi.mock("@/src/features/usage/server/meter", () => ({ runMetered: mocks.runMetered }));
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

import {
  addStandardParts,
  createChapter,
  createPart,
  deleteSection,
  listSections,
  reorderSections,
} from "@/src/features/research/server/sections";
import { createSkeleton } from "@/src/features/research/server/outline";
import {
  addPartAction,
  addSectionAction,
  addStandardPartsAction,
  assignNoteAction,
  assignSourceAction,
  reorderSectionsAction,
} from "@/src/features/research/actions/outline";
import { saveSectionTextAction } from "@/src/features/research/actions/section-text";
import { confirmSectionDraftModeAction, generateSectionDraftAction } from "@/src/features/research/actions/draft";
import { critiqueSectionAction } from "@/src/features/research/actions/critique";

const userId = "u1";
const projectId = "p1";

function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

function db() {
  return store.current!;
}

/** Chapter A (order 0) with parts a1, a2; chapter B (order 3) with part b1. */
function seedTwoChapters() {
  db().addSection({ id: "A", projectId, userId, order: 0, slot: "introduction", title: "Introduction", wordTarget: 1000 });
  db().addSection({ id: "a1", projectId, userId, order: 1, parentId: "A", slot: "opening", title: "Chapter opening", studentContent: "My intro." });
  db().addSection({ id: "a2", projectId, userId, order: 2, parentId: "A", slot: "background", title: "Background of the Study" });
  db().addSection({ id: "B", projectId, userId, order: 3, slot: "rrl", title: "Review of Related Literature" });
  db().addSection({ id: "b1", projectId, userId, order: 4, parentId: "B", slot: "opening", title: "Chapter opening" });
}

const ids = () => db().outline(projectId).map((row) => row.id);
const orders = () => db().outline(projectId).map((row) => row.order);

beforeEach(() => {
  store.current = createSectionStore();
  db().addProject({ id: projectId, userId, template: "FIVE_CHAPTER" });
  db().addProject({ id: "p2", userId: "u2", template: "FIVE_CHAPTER" });
  vi.clearAllMocks();
});

describe("createSkeleton", () => {
  it("makes chapters each followed by their starting parts", async () => {
    await createSkeleton(userId, { projectId, template: "FIVE_CHAPTER", wordTarget: 10000 });
    const rows = await listSections(userId, projectId);
    const g = groupOutline(rows);

    expect(g.map((n) => n.chapter.title)).toEqual(["The Problem and Its Setting", "Review of Related Literature",
      "Research Methodology", "Results and Discussion", "Summary, Conclusions, and Recommendations"]);
    expect(g[0].parts[0].title).toBe("Background of the Study");
    expect(g[0].parts.map((p) => p.title)).not.toContain("Objectives");
    expect(g[3].parts.map((p) => p.title)).toEqual(["Findings"]);
    expect(outlineBlocksAreValid(rows)).toBe(true);
  });

  it("uses the project's sub-questions and hypotheses", async () => {
    db().state.projects[0].subQuestions = [{ question: "Is A related to B?", rationale: "" }, { question: "Does C differ?", rationale: "" }];
    db().state.projects[0].hypotheses = { nullHypothesis: "There is no relationship.", alternativeHypothesis: "" };
    await createSkeleton(userId, { projectId, template: "FIVE_CHAPTER", wordTarget: 10000 });
    const g = groupOutline(await listSections(userId, projectId));

    expect(g[0].parts.map((p) => p.title)).toContain("Hypotheses");
    expect(g[3].parts.map((p) => p.title)).toEqual(["Findings: Is A related to B?", "Findings: Does C differ?"]);
  });

  it("a double-submitted createSkeleton still yields one outline", async () => {
    const [first, second] = await Promise.all([
      createSkeleton(userId, { projectId, template: "PROPOSAL", wordTarget: 6000 }),
      createSkeleton(userId, { projectId, template: "PROPOSAL", wordTarget: 6000 }),
    ]);
    const rows = db().outline(projectId);

    expect(rows.filter((row) => row.parentId === null)).toHaveLength(3);
    expect(rows).toHaveLength(3 + 7 + 3 + 8);
    expect(outlineBlocksAreValid(rows)).toBe(true);
    expect([first?.created, second?.created].sort()).toEqual([0, rows.length]);
  });

  it("does nothing when the project already has an outline", async () => {
    seedTwoChapters();
    expect(await createSkeleton(userId, { projectId, template: "FIVE_CHAPTER", wordTarget: 10000 }))
      .toEqual({ created: 0, alreadyPresent: true });
    expect(ids()).toEqual(["A", "a1", "a2", "B", "b1"]);
  });

  it("part word targets sum to their chapter's target (±50 per part for rounding)", async () => {
    await createSkeleton(userId, { projectId, template: "FIVE_CHAPTER", wordTarget: 12000 });
    for (const { chapter, parts } of groupOutline(db().outline(projectId))) {
      const sum = parts.reduce((total, part) => total + (part.wordTarget ?? 0), 0);
      expect(Math.abs(sum - chapter.wordTarget!), chapter.title).toBeLessThanOrEqual(50 * parts.length);
    }
  });

  it("refuses another user's project", async () => {
    expect(await createSkeleton(userId, { projectId: "p2", template: "FIVE_CHAPTER", wordTarget: 10000 })).toBeNull();
    expect(db().outline("p2")).toEqual([]);
  });
});

describe("parts", () => {
  it("createPart appends inside the chapter's block and keeps orders contiguous", async () => {
    seedTwoChapters();
    const part = await createPart(userId, { chapterId: "A", slot: "significance", title: "Significance of the Study", wordTarget: null });

    expect(part?.parentId).toBe("A");
    expect(ids()).toEqual(["A", "a1", "a2", part!.id, "B", "b1"]);
    expect(orders()).toEqual([0, 1, 2, 3, 4, 5]);
    expect(part?.order).toBe(3);
  });

  it("createPart refuses a parent that is itself a part, or another user's chapter", async () => {
    seedTwoChapters();
    db().addSection({ id: "X", projectId: "p2", userId: "u2", order: 0, slot: "introduction", title: "Theirs" });

    expect(await createPart(userId, { chapterId: "a1", slot: "x", title: "Nested", wordTarget: null })).toBeNull();
    expect(await createPart(userId, { chapterId: "X", slot: "x", title: "Theirs", wordTarget: null })).toBeNull();
    expect(ids()).toEqual(["A", "a1", "a2", "B", "b1"]);
    expect(db().outline("p2").map((row) => row.id)).toEqual(["X"]);
  });

  it("addStandardParts adds only missing slots and makes no AI call", async () => {
    seedTwoChapters();
    const first = await addStandardParts(userId, "A");
    const chapterA = groupOutline(db().outline(projectId))[0];

    expect(first).toEqual({ created: 6 });
    expect(chapterA.parts.map((p) => p.title)).toEqual(["Chapter opening", "Background of the Study",
      "Statement of the Problem", "Theoretical Framework", "Conceptual Framework", "Scope and Delimitations",
      "Significance of the Study", "Definition of Terms"]);
    expect(await addStandardParts(userId, "A")).toEqual({ created: 0 });
    expect(outlineBlocksAreValid(db().outline(projectId))).toBe(true);
    expect(mocks.runMetered).not.toHaveBeenCalled();
    expect(mocks.completeStructured).not.toHaveBeenCalled();
    expect(mocks.generateGeminiResearchJson).not.toHaveBeenCalled();
  });

  it("addStandardParts splits the chapter's target over the parts it adds", async () => {
    seedTwoChapters();
    await addStandardParts(userId, "A");
    const added = db().outline(projectId).filter((row) => row.parentId === "A" && !["a1", "a2"].includes(row.id));

    expect(added).toHaveLength(6);
    expect(added.every((row) => typeof row.wordTarget === "number" && row.wordTarget > 0)).toBe(true);
  });

  it("addStandardParts refuses a part id and another user's chapter", async () => {
    seedTwoChapters();
    expect(await addStandardParts(userId, "a1")).toBeNull();
    expect(await addStandardParts("u2", "A")).toBeNull();
    expect(ids()).toEqual(["A", "a1", "a2", "B", "b1"]);
  });

  it("createChapter adds a chapter with one 'Chapter opening' part at the end", async () => {
    seedTwoChapters();
    const created = await createChapter(userId, { projectId, slot: "custom-appendix-1", title: "Appendix", wordTarget: 500 });

    expect(created?.chapter).toMatchObject({ title: "Appendix", parentId: null, order: 5 });
    expect(created?.opening).toMatchObject({ title: "Chapter opening", slot: "opening", parentId: created?.chapter.id, order: 6, wordTarget: 500 });
    expect(outlineBlocksAreValid(db().outline(projectId))).toBe(true);
  });

  it("createChapter refuses another user's project", async () => {
    expect(await createChapter(userId, { projectId: "p2", slot: "x", title: "Theirs", wordTarget: null })).toBeNull();
    expect(db().outline("p2")).toEqual([]);
  });
});

describe("deleting", () => {
  it("deleting a chapter deletes its parts and renumbers", async () => {
    seedTwoChapters();
    db().state.notes.push({ id: "n1", projectId, userId, sectionId: "a1" });

    expect(await deleteSection(userId, "A")).toBe(true);
    expect(ids()).toEqual(["B", "b1"]);
    expect(orders()).toEqual([0, 1]);
    // The note on a deleted part returns to the project-level list.
    expect(db().state.notes[0].sectionId).toBeNull();
  });

  it("deleting the last part leaves the chapter in place", async () => {
    seedTwoChapters();
    expect(await deleteSection(userId, "b1")).toBe(true);
    expect(ids()).toEqual(["A", "a1", "a2", "B"]);
    expect(orders()).toEqual([0, 1, 2, 3]);
  });

  it("refuses another user's chapter and deletes nothing", async () => {
    seedTwoChapters();
    expect(await deleteSection("u2", "A")).toBe(false);
    expect(ids()).toEqual(["A", "a1", "a2", "B", "b1"]);
  });
});

describe("reordering", () => {
  it("moves a chapter with its whole block", async () => {
    seedTwoChapters();
    expect(await reorderSections(userId, projectId, ["B", "b1", "A", "a1", "a2"])).toBe(true);
    expect(ids()).toEqual(["B", "b1", "A", "a1", "a2"]);
  });

  it("moves a part within its chapter", async () => {
    seedTwoChapters();
    expect(await reorderSections(userId, projectId, ["A", "a2", "a1", "B", "b1"])).toBe(true);
    expect(ids()).toEqual(["A", "a2", "a1", "B", "b1"]);
  });

  it.each([
    ["separates a part from its chapter", ["A", "a1", "B", "a2", "b1"]],
    ["puts a part before any chapter", ["a1", "A", "a2", "B", "b1"]],
    ["leaves a row out", ["A", "a1", "a2", "B"]],
    ["names a row twice", ["A", "a1", "a1", "a2", "B", "b1"]],
    ["names a stranger's row", ["A", "a1", "a2", "B", "b1", "X"]],
  ])("refuses an order that %s, and nothing moves", async (_label, order) => {
    seedTwoChapters();
    db().addSection({ id: "X", projectId: "p2", userId: "u2", order: 0 });

    expect(await reorderSections(userId, projectId, order)).toBe(false);
    expect(ids()).toEqual(["A", "a1", "a2", "B", "b1"]);
    expect(orders()).toEqual([0, 1, 2, 3, 4]);
  });

  it("tells the student when the order was refused", async () => {
    seedTwoChapters();
    const state = await reorderSectionsAction({}, form({ projectId, orderedIds: "A,a1,B,a2,b1" }));

    expect(state.message).toMatch(/nothing moved/);
    expect(state.saved).toBeUndefined();
  });
});

describe("outline actions", () => {
  it("adding a section by hand adds a chapter with its opening, and hands back the opening", async () => {
    seedTwoChapters();
    const state = await addSectionAction({}, form({ projectId, title: "Appendix" }));
    const rows = db().outline(projectId);

    expect(state.saved).toBe(true);
    expect(rows.at(-1)).toMatchObject({ id: state.createdSectionId, title: "Chapter opening", parentId: rows.at(-2)!.id });
    expect(rows.at(-2)).toMatchObject({ title: "Appendix", parentId: null });
  });

  it("adds a template part from the menu, with its title from the template", async () => {
    seedTwoChapters();
    const state = await addPartAction({}, form({ projectId, chapterId: "A", slot: "objectives" }));
    const added = db().outline(projectId).find((row) => row.slot === "objectives");

    expect(state.saved).toBe(true);
    expect(added).toMatchObject({ parentId: "A", title: "Objectives", order: 3 });
    expect(state.createdSectionId).toBe(added?.id);
  });

  it("adds a custom part with a derived slot", async () => {
    seedTwoChapters();
    const state = await addPartAction({}, form({ projectId, chapterId: "B", title: "Local Studies" }));
    const added = db().outline(projectId).find((row) => row.title === "Local Studies");

    expect(state.saved).toBe(true);
    expect(added?.parentId).toBe("B");
    expect(added?.slot).toMatch(/^custom-local-studies-/);
  });

  it("refuses a menu part the chapter already has, and a slot the chapter's menu does not offer", async () => {
    seedTwoChapters();
    expect((await addPartAction({}, form({ projectId, chapterId: "A", slot: "background" }))).message).toBeTruthy();
    expect((await addPartAction({}, form({ projectId, chapterId: "A", slot: "themes" }))).message).toBeTruthy();
    expect(ids()).toEqual(["A", "a1", "a2", "B", "b1"]);
  });

  it("adds the standard parts for free", async () => {
    seedTwoChapters();
    expect(await addStandardPartsAction({}, form({ projectId, chapterId: "B" }))).toEqual({ saved: true });
    expect(groupOutline(db().outline(projectId))[1].parts.map((p) => p.title))
      .toEqual(["Chapter opening", "Themes", "Synthesis", "Research Gap"]);
    expect(mocks.runMetered).not.toHaveBeenCalled();
  });
});

describe("a chapter holds no writing", () => {
  beforeEach(() => {
    seedTwoChapters();
    db().state.sources.push({ id: "s1", projectId, userId });
    db().state.notes.push({ id: "n1", projectId, userId, sectionId: null });
  });

  const snapshot = () => structuredClone(db().state);

  it.each([
    ["saveSectionText", () => saveSectionTextAction({ projectId, sectionId: "A", text: "Into the chapter", basis: "" })],
    ["runStructure", () => generateSectionDraftAction({}, form({ projectId, sectionId: "A", mode: "STRUCTURE", quotedCredits: "999" }))],
    ["runDraft confirmation", () => confirmSectionDraftModeAction({}, form({ projectId, sectionId: "A", mode: "DRAFT" }))],
    ["runCoach", () => generateSectionDraftAction({}, form({ projectId, sectionId: "A", mode: "COACH", quotedCredits: "999" }))],
    ["assignSource", () => assignSourceAction({}, form({ projectId, sectionId: "A", sourceId: "s1", assigned: "on" }))],
    ["assignNote", () => assignNoteAction({}, form({ projectId, sectionId: "A", noteId: "n1" }))],
    ["runCritique", () => critiqueSectionAction({}, form({ projectId, sectionId: "A" }))],
  ])("%s refuses a chapter id", async (_name, run) => {
    db().state.sections[0].studentContent = "";
    const before = snapshot();
    const result = (await run()) as { message?: string; status?: string };

    expect(result.message).toMatch(/could not be found/);
    expect(db().state).toEqual(before);
    expect(mocks.runMetered).not.toHaveBeenCalled();
  });

  it("the same calls reach a part", async () => {
    expect(await saveSectionTextAction({ projectId, sectionId: "a2", text: "Mine", basis: "" })).toEqual({ status: "saved" });
    expect(await assignSourceAction({}, form({ projectId, sectionId: "a2", sourceId: "s1", assigned: "on" }))).toEqual({ saved: true });
    expect(await assignNoteAction({}, form({ projectId, sectionId: "a2", noteId: "n1" }))).toEqual({ saved: true });
  });
});
