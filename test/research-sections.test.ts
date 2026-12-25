import { beforeEach, describe, expect, it, vi } from "vitest";
import { ResearchTemplate } from "@prisma/client";

// Ownership and write-shape tests for R4's server layer, per testing.md §3:
// one test per `server/` entry point that takes an id from a request, asserting
// the `where` clause carries `userId`.
//
// A section is reached through a project, which is the nested case roadmap.md §12
// risk 9 names. `project: { userId }` reads naturally and asks the wrong
// question, so these assert on the argument the query was called with rather than
// on a returned row — a test that seeded two users and checked the result would
// pass against a query that fetched everything and filtered in JS.

const mocks = vi.hoisted(() => ({
  sectionFindMany: vi.fn(),
  sectionFindFirst: vi.fn(),
  sectionCreate: vi.fn(),
  sectionCreateMany: vi.fn(),
  sectionUpdate: vi.fn(),
  sectionUpdateMany: vi.fn(),
  sectionDeleteMany: vi.fn(),
  sectionAggregate: vi.fn(),
  sectionCount: vi.fn(),
  projectFindFirst: vi.fn(),
  sourceFindFirst: vi.fn(),
  noteFindFirst: vi.fn(),
  noteUpdateMany: vi.fn(),
  transaction: vi.fn(),
  // The set-based renumber (server/renumber.ts) goes through $executeRaw with
  // a Prisma.Sql; the mock hands the Sql back so a test can read its values:
  // [ids, values, projectId, userId, parentId?].
  executeRaw: vi.fn((sql: { values: unknown[] }) => sql),
}));

/** Each renumber statement's [ids, orders, projectId, userId], in batch order. */
const rawWrites = () =>
  mocks.executeRaw.mock.calls.map((call) => call[0].values as [string[], number[], string, string]);

// `server/outline.ts` reaches the provider chain at module load, which reads the
// server env. Stubbed because nothing here makes a call — `createSkeleton` is the
// free half of that module, and the generation half has its own test file.
vi.mock("@/src/lib/ai/providers/index", () => ({
  completeStructured: vi.fn(),
  getGroqProvider: () => null,
  getOpenRouterProvider: () => null,
}));
vi.mock("@/src/lib/ai/gemini/client", () => ({
  isGeminiConfigured: () => false,
  geminiResearchModel: "gemini-test",
}));
vi.mock("@/src/lib/ai/gemini/research", () => ({
  generateGeminiResearchJson: vi.fn(),
}));

vi.mock("@/src/lib/db/client", () => ({
  prisma: {
    researchSection: {
      findMany: mocks.sectionFindMany,
      findFirst: mocks.sectionFindFirst,
      create: mocks.sectionCreate,
      createMany: mocks.sectionCreateMany,
      update: mocks.sectionUpdate,
      updateMany: mocks.sectionUpdateMany,
      deleteMany: mocks.sectionDeleteMany,
      aggregate: mocks.sectionAggregate,
      count: mocks.sectionCount,
    },
    researchProject: { findFirst: mocks.projectFindFirst },
    researchSource: { findFirst: mocks.sourceFindFirst },
    researchNote: {
      findFirst: mocks.noteFindFirst,
      updateMany: mocks.noteUpdateMany,
    },
    $transaction: mocks.transaction,
    $executeRaw: mocks.executeRaw,
  },
}));

import {
  createChapter,
  deleteSection,
  getSection,
  listAssignedSourceIds,
  listSections,
  renameSection,
  reorderSections,
  saveBriefs,
  setNoteAssignment,
  setSourceAssignment,
  setWordTarget,
  updateBrief,
} from "@/src/features/research/server/sections";
import { createSkeleton } from "@/src/features/research/server/outline";

const row = {
  id: "sec1",
  slot: "introduction",
  title: "Introduction",
  order: 0,
  brief: null,
  wordTarget: 2400,
  generationCount: 0,
  briefEditedAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  projectId: "p1",
  sources: [{ id: "s1" }],
};

beforeEach(() => {
  for (const mock of Object.values(mocks)) {
    mock.mockReset();
  }

  mocks.sectionFindMany.mockResolvedValue([row]);
  // Carries `userId` because `setSourceAssignment` selects it — it compares both
  // rows' owners rather than trusting either parent chain.
  mocks.sectionFindFirst.mockResolvedValue({ ...row, userId: "u1" });
  mocks.sectionCreate.mockResolvedValue(row);
  mocks.sectionCreateMany.mockResolvedValue({ count: 4 });
  mocks.sectionUpdate.mockResolvedValue(row);
  mocks.sectionUpdateMany.mockResolvedValue({ count: 1 });
  mocks.sectionDeleteMany.mockResolvedValue({ count: 1 });
  mocks.sectionAggregate.mockResolvedValue({ _max: { order: 3 } });
  mocks.sectionCount.mockResolvedValue(0);
  mocks.projectFindFirst.mockResolvedValue({ id: "p1" });
  mocks.sourceFindFirst.mockResolvedValue({
    id: "s1",
    projectId: "p1",
    userId: "u1",
  });
  mocks.noteFindFirst.mockResolvedValue({
    id: "n1",
    projectId: "p1",
    userId: "u1",
  });
  mocks.noteUpdateMany.mockResolvedValue({ count: 1 });
  // The array form returns one result per statement.
  mocks.transaction.mockImplementation(async (ops: unknown[]) =>
    ops.map(() => ({ count: 1 })),
  );
});

describe("reads are scoped to the caller", () => {
  it("lists sections by project and user", async () => {
    await listSections("u1", "p1");

    expect(mocks.sectionFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { projectId: "p1", userId: "u1" },
        orderBy: { order: "asc" },
      }),
    );
  });

  it("reads one section by id and user, never by id alone", async () => {
    await getSection("u1", "sec1");

    expect(mocks.sectionFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "sec1", userId: "u1" } }),
    );
  });

  it("flattens assignments to ids for the board", async () => {
    const sections = await listSections("u1", "p1");

    expect(sections[0].sourceIds).toEqual(["s1"]);
    expect(sections[0]).not.toHaveProperty("sources");
  });

  it("lists assigned source ids without duplicates", async () => {
    mocks.sectionFindMany.mockResolvedValue([
      { sources: [{ id: "s1" }, { id: "s2" }] },
      { sources: [{ id: "s2" }] },
    ]);

    expect(await listAssignedSourceIds("u1", "p1")).toEqual(["s1", "s2"]);
  });
});

describe("writes are scoped to the caller", () => {
  it("renames through updateMany with userId in the where", async () => {
    // updateMany rather than update: the unique-argument form takes only the id,
    // so scoping would need a separate read, and a read-then-write is a hole.
    await renameSection("u1", "sec1", "Chapter 1");

    expect(mocks.sectionUpdateMany).toHaveBeenCalledWith({
      where: { id: "sec1", userId: "u1" },
      data: { title: "Chapter 1" },
    });
  });

  it("reports a miss rather than throwing when nothing matched", async () => {
    // Zero rows updated is what a stranger's id produces, and the action turns
    // it into the same "could not be found" a missing row gives.
    mocks.sectionUpdateMany.mockResolvedValue({ count: 0 });

    expect(await renameSection("u1", "sec1", "x")).toBe(false);
    expect(await setWordTarget("u1", "sec1", 100)).toBe(false);
    expect(await updateBrief("u1", "sec1", {})).toBe(false);
  });

  it("stamps briefEditedAt on a hand edit", async () => {
    await updateBrief("u1", "sec1", { argument: "mine" });

    const call = mocks.sectionUpdateMany.mock.calls[0][0];

    expect(call.where).toEqual({ id: "sec1", userId: "u1" });
    expect(call.data.briefEditedAt).toBeInstanceOf(Date);
  });

  it("clears a word target with null rather than zeroing it", async () => {
    await setWordTarget("u1", "sec1", null);

    expect(mocks.sectionUpdateMany).toHaveBeenCalledWith({
      where: { id: "sec1", userId: "u1" },
      data: { wordTarget: null },
    });
  });
});

describe("creating a chapter", () => {
  beforeEach(() => {
    // The chapter and its opening are two creates in one batch; each resolves
    // to its row.
    mocks.transaction.mockImplementation(async (ops: unknown[]) => Promise.all(ops));
  });

  it("writes the chapter and its 'Chapter opening' part together, the part pointing at the chapter", async () => {
    await createChapter("u1", { projectId: "p1", slot: "custom-appendix-4", title: "Appendix", wordTarget: 300 });

    const [chapter, opening] = mocks.sectionCreate.mock.calls.map((call) => call[0].data);
    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(chapter).toMatchObject({ title: "Appendix", order: 4, userId: "u1", projectId: "p1" });
    expect(chapter.parentId).toBeUndefined();
    expect(opening).toMatchObject({ title: "Chapter opening", slot: "opening", parentId: chapter.id, order: 5, wordTarget: 300 });
  });

  it("establishes ownership of the parent before writing a child", async () => {
    await createChapter("u1", {
      projectId: "p1",
      slot: "custom-appendix-4",
      title: "Appendix",
      wordTarget: null,
    });

    // A create cannot be scoped by a `where`, so this check has to be its own
    // query.
    expect(mocks.projectFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "p1", userId: "u1" } }),
    );
  });

  it("refuses without writing when the project is not the caller's", async () => {
    mocks.projectFindFirst.mockResolvedValue(null);

    expect(
      await createChapter("u1", {
        projectId: "p1",
        slot: "x",
        title: "X",
        wordTarget: null,
      }),
    ).toBeNull();
    expect(mocks.sectionCreate).not.toHaveBeenCalled();
  });

  it("takes the next order from the current maximum, not the row count", async () => {
    // A deletion leaves a gap, and `order` is unique per project.
    await createChapter("u1", {
      projectId: "p1",
      slot: "x",
      title: "X",
      wordTarget: null,
    });

    expect(mocks.sectionAggregate).toHaveBeenCalledWith(
      expect.objectContaining({ where: { projectId: "p1", userId: "u1" } }),
    );
    expect(mocks.sectionCreate.mock.calls[0][0].data.order).toBe(4);
  });

  it("starts at zero for the first section", async () => {
    mocks.sectionAggregate.mockResolvedValue({ _max: { order: null } });

    await createChapter("u1", {
      projectId: "p1",
      slot: "x",
      title: "X",
      wordTarget: null,
    });

    expect(mocks.sectionCreate.mock.calls[0][0].data.order).toBe(0);
  });
});

describe("createSkeleton", () => {
  beforeEach(() => {
    mocks.transaction.mockImplementation(async (ops: unknown[]) => Promise.all(ops));
  });

  it("uses createMany with skipDuplicates in one batch, never an interactive transaction", async () => {
    // architecture.md §2: the transaction pooler makes the callback form unsafe,
    // so idempotency comes from @@unique([projectId, order]) plus skipDuplicates,
    // and from ids derived from the position (piece 2a).
    await createSkeleton("u1", {
      projectId: "p1",
      template: ResearchTemplate.IMRAD,
      wordTarget: 12_000,
    });

    expect(mocks.sectionCreateMany).toHaveBeenCalledTimes(2);
    for (const call of mocks.sectionCreateMany.mock.calls) {
      expect(call[0]).toEqual(expect.objectContaining({ skipDuplicates: true }));
    }
    expect(Array.isArray(mocks.transaction.mock.calls[0][0])).toBe(true);
  });

  it("derives the same ids on a second run, so a double-submit cannot interleave two outlines", async () => {
    const input = { projectId: "p1", template: ResearchTemplate.IMRAD, wordTarget: 12_000 };
    await createSkeleton("u1", input);
    await createSkeleton("u1", input);

    const [first, , second] = mocks.sectionCreateMany.mock.calls.map((call) => call[0].data.map((row: { id: string }) => row.id));
    expect(second).toEqual(first);
    expect(first.every((id: string) => /^c[a-z0-9]{24}$/.test(id))).toBe(true);
  });

  it("writes parts after their chapters, each pointing at its chapter", async () => {
    await createSkeleton("u1", { projectId: "p1", template: ResearchTemplate.IMRAD, wordTarget: 12_000 });

    const chapters = mocks.sectionCreateMany.mock.calls[0][0].data;
    const parts = mocks.sectionCreateMany.mock.calls[1][0].data;
    const chapterIds = new Set(chapters.map((row: { id: string }) => row.id));
    expect(parts.length).toBeGreaterThan(0);
    for (const part of parts) {
      expect(chapterIds.has(part.parentId)).toBe(true);
      expect(part).toMatchObject({ userId: "u1", projectId: "p1" });
    }
  });

  it("writes one chapter per template slot, carrying the owner", async () => {
    await createSkeleton("u1", {
      projectId: "p1",
      template: ResearchTemplate.IMRAD,
      wordTarget: 12_000,
    });

    const data = mocks.sectionCreateMany.mock.calls[0][0].data;

    expect(data).toHaveLength(4);
    expect(data.map((entry: { slot: string }) => entry.slot)).toEqual([
      "introduction",
      "methodology",
      "results",
      "discussion",
    ]);
    for (const entry of data) {
      expect(entry.userId).toBe("u1");
      expect(entry.projectId).toBe("p1");
    }
  });

  it("apportions the word target across the sections", async () => {
    await createSkeleton("u1", {
      projectId: "p1",
      template: ResearchTemplate.FIVE_CHAPTER,
      wordTarget: 12_000,
    });

    const data = mocks.sectionCreateMany.mock.calls[0][0].data;
    // The chapters: parts split each chapter's share again.
    const total = data.reduce(
      (sum: number, entry: { wordTarget: number }) => sum + entry.wordTarget,
      0,
    );

    expect(data).toHaveLength(5);
    // Rounding to fifty per section is the only drift permitted.
    expect(Math.abs(total - 12_000)).toBeLessThanOrEqual(5 * 25);
  });

  it("reports an outline that was already there rather than duplicating it", async () => {
    // skipDuplicates means a double-submit inserts nothing, and the count is how
    // that is detected — read off the write rather than guessed from a preceding
    // count that could be stale.
    mocks.sectionCreateMany.mockResolvedValue({ count: 0 });

    const result = await createSkeleton("u1", {
      projectId: "p1",
      template: ResearchTemplate.IMRAD,
      wordTarget: 12_000,
    });

    expect(result).toEqual({ created: 0, alreadyPresent: true });
  });

  it("leaves a project that already has rows alone, without writing", async () => {
    mocks.sectionCount.mockResolvedValue(3);

    expect(await createSkeleton("u1", { projectId: "p1", template: ResearchTemplate.IMRAD, wordTarget: 12_000 }))
      .toEqual({ created: 0, alreadyPresent: true });
    expect(mocks.sectionCount).toHaveBeenCalledWith({ where: { projectId: "p1", userId: "u1" } });
    expect(mocks.sectionCreateMany).not.toHaveBeenCalled();
  });

  it("refuses without writing when the project is not the caller's", async () => {
    mocks.projectFindFirst.mockResolvedValue(null);

    expect(
      await createSkeleton("u1", {
        projectId: "p1",
        template: ResearchTemplate.IMRAD,
        wordTarget: 12_000,
      }),
    ).toBeNull();
    expect(mocks.sectionCreateMany).not.toHaveBeenCalled();
  });
});

describe("deleteSection closes the gap it leaves", () => {
  beforeEach(() => {
    // The rows left behind after removing sec1 from a four-section outline.
    mocks.sectionFindMany.mockResolvedValue([
      { id: "sec2" },
      { id: "sec3" },
      { id: "sec4" },
    ]);
  });

  it("deletes owner-scoped", async () => {
    await deleteSection("u1", "sec1");

    expect(mocks.sectionDeleteMany).toHaveBeenCalledWith({
      where: { id: "sec1", userId: "u1" },
    });
  });

  it("renumbers the survivors contiguously from zero", async () => {
    // data-model.md §6 makes `order` contiguous from 0 an invariant the action
    // layer keeps. A bare delete broke it: removing order 1 from [0,1,2,3] left
    // [0,2,3], and since the board renders `order + 1` the outline read 1, 3, 4
    // after a reload.
    await deleteSection("u1", "sec1");

    const [, final] = rawWrites();

    expect(final[0]).toEqual(["sec2", "sec3", "sec4"]);
    expect(final[1]).toEqual([0, 1, 2]);
  });

  it("parks the survivors on negative orders first", async () => {
    // The same non-deferrable unique index that shapes reorderSections: pulling
    // [0,2,3] down to [0,1,2] writes 1 onto a row that has not vacated 2 yet.
    await deleteSection("u1", "sec1");

    expect(rawWrites().map((write) => write[1])).toEqual([[-1, -2, -3], [0, 1, 2]]);
  });

  it("puts the delete and the renumber in one batch", async () => {
    // So there is no observable state where the section is gone and the outline
    // still has a hole.
    await deleteSection("u1", "sec1");

    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    // The delete, then the two renumber statements: parked, then final.
    expect(mocks.transaction.mock.calls[0][0]).toHaveLength(1 + 2);
  });

  it("scopes every renumber statement to the caller and the project", async () => {
    await deleteSection("u1", "sec1");

    expect(rawWrites()).toHaveLength(2);
    for (const [, , projectId, userId] of rawWrites()) {
      expect({ projectId, userId }).toEqual({ projectId: "p1", userId: "u1" });
    }
  });

  it("refuses without deleting when the section is not the caller's", async () => {
    mocks.sectionFindFirst.mockResolvedValue(null);

    expect(await deleteSection("u1", "sec1")).toBe(false);
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.sectionDeleteMany).not.toHaveBeenCalled();
  });

  it("still deletes the last remaining section, with nothing to renumber", async () => {
    mocks.sectionFindMany.mockResolvedValue([]);

    expect(await deleteSection("u1", "sec1")).toBe(true);
    expect(mocks.transaction.mock.calls[0][0]).toHaveLength(1);
  });
});

describe("setNoteAssignment", () => {
  it("files a note under a section, owner-scoped on both rows", async () => {
    const outcome = await setNoteAssignment("u1", {
      noteId: "n1",
      sectionId: "sec1",
    });

    expect(outcome).toEqual({ ok: true });
    expect(mocks.noteFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "n1", userId: "u1" } }),
    );
    // Parts only: a chapter holds no notes of its own (piece 2a).
    expect(mocks.sectionFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "sec1", userId: "u1", parentId: { not: null } } }),
    );
    expect(mocks.noteUpdateMany).toHaveBeenCalledWith({
      where: { id: "n1", userId: "u1" },
      data: { sectionId: "sec1" },
    });
  });

  it("refuses a note from another project and writes nothing", async () => {
    // The same cross-project rule as source assignment, from the same helper —
    // risk 9, with the note standing where a source stands.
    mocks.noteFindFirst.mockResolvedValue({
      id: "n9",
      projectId: "p2",
      userId: "u1",
    });

    const outcome = await setNoteAssignment("u1", {
      noteId: "n9",
      sectionId: "sec1",
    });

    expect(outcome).toEqual({
      ok: false,
      message: "A note can only be filed under a section of the same project.",
    });
    expect(mocks.noteUpdateMany).not.toHaveBeenCalled();
  });

  it("refuses a note belonging to another account", async () => {
    mocks.noteFindFirst.mockResolvedValue(null);

    const outcome = await setNoteAssignment("u1", {
      noteId: "n9",
      sectionId: "sec1",
    });

    expect(outcome.ok).toBe(false);
    expect(mocks.noteUpdateMany).not.toHaveBeenCalled();
  });

  it("refuses a section belonging to another account", async () => {
    mocks.sectionFindFirst.mockResolvedValue(null);

    const outcome = await setNoteAssignment("u1", {
      noteId: "n1",
      sectionId: "sec-other",
    });

    expect(outcome).toEqual({
      ok: false,
      message: "That section could not be found.",
    });
    expect(mocks.noteUpdateMany).not.toHaveBeenCalled();
  });

  it("clears the assignment with null, without looking up a section", async () => {
    // There is no section to cross-check against when a note is being returned to
    // the project-level list, only a note to confirm the caller owns.
    const outcome = await setNoteAssignment("u1", {
      noteId: "n1",
      sectionId: null,
    });

    expect(outcome).toEqual({ ok: true });
    expect(mocks.sectionFindFirst).not.toHaveBeenCalled();
    expect(mocks.noteUpdateMany).toHaveBeenCalledWith({
      where: { id: "n1", userId: "u1" },
      data: { sectionId: null },
    });
  });

  it("moves rather than copies — one section per note", async () => {
    // ResearchNote.sectionId is a scalar, so the write is an assignment and not
    // an insert into a join table. Filing it here takes it off wherever it was.
    await setNoteAssignment("u1", { noteId: "n1", sectionId: "sec-new" });

    expect(mocks.noteUpdateMany).toHaveBeenCalledTimes(1);
    expect(mocks.noteUpdateMany.mock.calls[0][0].data).toEqual({
      sectionId: "sec-new",
    });
  });

  it("reports a miss when the note vanished between read and write", async () => {
    mocks.noteUpdateMany.mockResolvedValue({ count: 0 });

    const outcome = await setNoteAssignment("u1", {
      noteId: "n1",
      sectionId: "sec1",
    });

    expect(outcome.ok).toBe(false);
  });
});

describe("reorderSections", () => {
  beforeEach(() => {
    // Two chapters, so swapping them is a valid outline.
    mocks.sectionFindMany.mockResolvedValue([
      { id: "a", parentId: null },
      { id: "b", parentId: null },
    ]);
  });

  it("reads the project's rows owner-scoped, to check the order first", async () => {
    await reorderSections("u1", "p1", ["b", "a"]);

    expect(mocks.sectionFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { projectId: "p1", userId: "u1" } }),
    );
  });

  it("refuses an order that would split a part from its chapter, writing nothing", async () => {
    mocks.sectionFindMany.mockResolvedValue([
      { id: "a", parentId: null },
      { id: "a1", parentId: "a" },
      { id: "b", parentId: null },
    ]);

    expect(await reorderSections("u1", "p1", ["a", "b", "a1"])).toBe(false);
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.sectionUpdateMany).not.toHaveBeenCalled();
    expect(mocks.executeRaw).not.toHaveBeenCalled();
  });

  it("parks every row on a negative order before writing the final ones", async () => {
    // The unique index on (projectId, order) is not deferrable, so writing final
    // orders directly collides the moment two rows swap. Asserted against a real
    // Postgres in research-section-sql.test.ts; this pins the shape that avoids
    // it, because a "simplification" back to one pass is a silent regression.
    await reorderSections("u1", "p1", ["b", "a"]);

    const statements = mocks.transaction.mock.calls[0][0];

    expect(statements).toHaveLength(2);
    expect(rawWrites().map((write) => write[1])).toEqual([[-1, -2], [0, 1]]);
  });

  it("sends both passes in one batch, so a failure cannot leave negatives behind", async () => {
    await reorderSections("u1", "p1", ["b", "a"]);

    expect(mocks.transaction).toHaveBeenCalledTimes(1);
  });

  it("uses the array form of $transaction, not the interactive callback", async () => {
    await reorderSections("u1", "p1", ["b", "a"]);

    expect(Array.isArray(mocks.transaction.mock.calls[0][0])).toBe(true);
  });

  it("carries userId and projectId on every statement", async () => {
    await reorderSections("u1", "p1", ["b", "a"]);

    expect(rawWrites()).toHaveLength(2);
    for (const [, , projectId, userId] of rawWrites()) {
      expect({ projectId, userId }).toEqual({ projectId: "p1", userId: "u1" });
    }
  });

  it("does nothing at all for an empty order", async () => {
    expect(await reorderSections("u1", "p1", [])).toBe(true);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
});

describe("setSourceAssignment", () => {
  it("reads both rows owner-scoped before comparing them", async () => {
    await setSourceAssignment("u1", {
      sectionId: "sec1",
      sourceId: "s1",
      assigned: true,
    });

    // Parts only: a chapter holds no sources of its own (piece 2a).
    expect(mocks.sectionFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "sec1", userId: "u1", parentId: { not: null } } }),
    );
    expect(mocks.sourceFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "s1", userId: "u1" } }),
    );
  });

  it("refuses a source from another project and writes nothing", async () => {
    // The rule R4's testing section calls out by name.
    mocks.sourceFindFirst.mockResolvedValue({
      id: "s9",
      projectId: "p2",
      userId: "u1",
    });

    const outcome = await setSourceAssignment("u1", {
      sectionId: "sec1",
      sourceId: "s9",
      assigned: true,
    });

    expect(outcome).toEqual({
      ok: false,
      message: "A source can only be assigned to a section of the same project.",
    });
    expect(mocks.sectionUpdate).not.toHaveBeenCalled();
  });

  it("refuses when the source is not the caller's at all", async () => {
    mocks.sourceFindFirst.mockResolvedValue(null);

    const outcome = await setSourceAssignment("u1", {
      sectionId: "sec1",
      sourceId: "s9",
      assigned: true,
    });

    expect(outcome.ok).toBe(false);
    expect(mocks.sectionUpdate).not.toHaveBeenCalled();
  });

  it("keeps userId in the where on the write itself", async () => {
    await setSourceAssignment("u1", {
      sectionId: "sec1",
      sourceId: "s1",
      assigned: true,
    });

    expect(mocks.sectionUpdate.mock.calls[0][0].where).toEqual({
      id: "sec1",
      userId: "u1",
    });
  });

  it("connects when assigning and disconnects when unassigning", async () => {
    await setSourceAssignment("u1", {
      sectionId: "sec1",
      sourceId: "s1",
      assigned: true,
    });
    expect(mocks.sectionUpdate.mock.calls[0][0].data.sources).toEqual({
      connect: { id: "s1" },
    });

    mocks.sectionUpdate.mockClear();

    await setSourceAssignment("u1", {
      sectionId: "sec1",
      sourceId: "s1",
      assigned: false,
    });
    expect(mocks.sectionUpdate.mock.calls[0][0].data.sources).toEqual({
      disconnect: { id: "s1" },
    });
  });
});

describe("saveBriefs", () => {
  const writes = [
    { sectionId: "sec1", brief: { argument: "a" } },
    { sectionId: "sec2", brief: { argument: "b" } },
  ];

  it("preserves a hand-edited brief by default, in the where clause", async () => {
    // Summary's contract. Filtering in the query rather than deciding in
    // application code after a read means there is no window where a concurrent
    // edit is overwritten.
    await saveBriefs("u1", writes);

    for (const call of mocks.sectionUpdateMany.mock.calls) {
      expect(call[0].where).toEqual(
        expect.objectContaining({ userId: "u1", briefEditedAt: null }),
      );
    }
  });

  it("drops the guard only when told to replace edits", async () => {
    await saveBriefs("u1", writes, { preserveEdited: false });

    for (const call of mocks.sectionUpdateMany.mock.calls) {
      expect(call[0].where).not.toHaveProperty("briefEditedAt");
      expect(call[0].where.userId).toBe("u1");
    }
  });

  it("increments generationCount and clears the edit marker", async () => {
    await saveBriefs("u1", writes, { preserveEdited: false });

    const data = mocks.sectionUpdateMany.mock.calls[0][0].data;

    expect(data.generationCount).toEqual({ increment: 1 });
    expect(data.briefEditedAt).toBeNull();
  });

  it("returns how many briefs were actually written", async () => {
    // Which is how the action tells the student that some were preserved.
    mocks.transaction.mockResolvedValue([{ count: 1 }, { count: 0 }]);

    expect(await saveBriefs("u1", writes)).toBe(1);
  });

  it("writes nothing and touches no transaction for an empty list", async () => {
    expect(await saveBriefs("u1", [])).toBe(0);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("uses the array form of $transaction", async () => {
    await saveBriefs("u1", writes);

    expect(Array.isArray(mocks.transaction.mock.calls[0][0])).toBe(true);
  });
});
