import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  findOrphanedDocuments,
  isOrphanedDocument,
} from "@/src/features/documents/domain/orphan-documents.mjs";

const mocks = vi.hoisted(() => ({
  events: [] as string[],
  projectDelete: vi.fn(), documentFind: vi.fn(), messageFind: vi.fn(), documentDelete: vi.fn(),
  removeFiles: vi.fn(), warn: vi.fn(),
}));
vi.mock("@/src/lib/db/client", () => {
  const tx = {
    researchProject: { deleteMany: mocks.projectDelete },
    document: { findMany: mocks.documentFind, deleteMany: mocks.documentDelete },
    chatMessage: { findMany: mocks.messageFind },
  };
  return {
    prisma: {
      ...tx,
      $transaction: async (run: (client: typeof tx) => Promise<unknown>) => {
        const result = await run(tx);
        mocks.events.push("commit");
        return result;
      },
    },
  };
});
vi.mock("@/src/features/documents/server/remove-stored-files", () => ({ removeStoredDocumentFiles: mocks.removeFiles }));

const { deleteProject } = await import("@/src/features/research/server/projects");

type Row = {
  id: string; origin: string; collectionId: string | null; storageBucket: string | null; storagePath: string | null;
  summary: { id: string } | null; flashcardSet: { id: string } | null; quizSet: { id: string } | null;
  _count: { researchSources: number; chatSessions: number; progressEvents: number };
};
const doc = (id: string, extra: Partial<Row> = {}, counts: Partial<Row["_count"]> = {}): Row => ({
  id, origin: "RESEARCH_SOURCE", collectionId: null, storageBucket: "documents", storagePath: `user-1/${id}.pdf`,
  summary: null, flashcardSet: null, quizSet: null,
  ...extra, _count: { researchSources: 0, chatSessions: 0, progressEvents: 0, ...counts },
});

const use = (extra = {}) => ({
  origin: "RESEARCH_SOURCE", inCollection: false, otherSources: 0, chatSessions: 0, progressEvents: 0,
  summary: false, flashcardSet: false, quizSet: false, attachedToMessage: false, ...extra,
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.events.length = 0;
  mocks.projectDelete.mockImplementation(async () => { mocks.events.push("delete project"); return { count: 1 }; });
  mocks.documentDelete.mockImplementation(async ({ where }: { where: { id: { in: string[] } } }) => {
    mocks.events.push("delete documents " + where.id.in.join(","));
    return { count: where.id.in.length };
  });
  mocks.messageFind.mockResolvedValue([]);
  mocks.documentFind.mockResolvedValueOnce([]).mockResolvedValue([]);
  mocks.removeFiles.mockImplementation(async () => { mocks.events.push("remove files"); });
});

describe("the orphan rule", () => {
  it("removes only a hidden document nothing else uses", () => {
    expect(isOrphanedDocument(use())).toBe(true);
    expect(isOrphanedDocument(use({ origin: "CHAT_ATTACHMENT" }))).toBe(true);
    expect(isOrphanedDocument(use({ origin: "LIBRARY" }))).toBe(false);
    for (const used of [
      { inCollection: true }, { otherSources: 1 }, { chatSessions: 1 }, { progressEvents: 1 }, { summary: true },
      { flashcardSet: true }, { quizSet: true }, { attachedToMessage: true },
    ]) expect(isOrphanedDocument(use(used)), JSON.stringify(used)).toBe(false);
  });
});

describe("deleting a project", () => {
  it("deletes a PDF only this project used, in the transaction, and its stored file after commit", async () => {
    mocks.documentFind.mockReset();
    mocks.documentFind.mockResolvedValueOnce([doc("only-here")]).mockResolvedValueOnce([]);
    await expect(deleteProject("user-1", { projectId: "p1" })).resolves.toBe(true);
    expect(mocks.events).toEqual(["delete project", "delete documents only-here", "commit", "remove files"]);
    expect(mocks.removeFiles).toHaveBeenCalledWith([{ storageBucket: "documents", storagePath: "user-1/only-here.pdf" }]);
    const find = mocks.documentFind.mock.calls[0][0];
    expect(find.where).toMatchObject({ userId: "user-1", researchSources: { some: { projectId: "p1", userId: "user-1" } } });
    expect(find.select._count.select.researchSources).toEqual({ where: { projectId: { not: "p1" } } });
  });

  it("keeps a PDF that is visible in the Library", async () => {
    mocks.documentFind.mockReset();
    mocks.documentFind.mockResolvedValueOnce([doc("in-library", { origin: "LIBRARY" })]);
    await deleteProject("user-1", { projectId: "p1" });
    expect(mocks.documentDelete).not.toHaveBeenCalled();
    expect(mocks.removeFiles).not.toHaveBeenCalled();
  });

  it("leaves a Library document added to the project, and a chat-attached one, in place", async () => {
    mocks.documentFind.mockReset();
    mocks.documentFind.mockResolvedValueOnce([doc("added-library", { origin: "LIBRARY" }), doc("added-attached", { origin: "CHAT_ATTACHMENT" })]);
    mocks.messageFind.mockResolvedValueOnce([{ attachedDocumentId: "added-attached" }]);
    await deleteProject("user-1", { projectId: "p1" });
    expect(mocks.documentDelete).not.toHaveBeenCalled();
    expect(mocks.removeFiles).not.toHaveBeenCalled();
  });

  it("keeps a hidden PDF that sits in a Library collection", async () => {
    mocks.documentFind.mockReset();
    mocks.documentFind.mockResolvedValueOnce([doc("filed", { collectionId: "c1" })]);
    await deleteProject("user-1", { projectId: "p1" });
    expect(mocks.documentDelete).not.toHaveBeenCalled();
  });

  it("keeps a PDF a chat attached while the project was being deleted", async () => {
    mocks.documentFind.mockReset();
    mocks.documentFind.mockResolvedValueOnce([doc("a"), doc("b")]).mockResolvedValueOnce([]);
    mocks.messageFind.mockResolvedValueOnce([]).mockResolvedValueOnce([{ attachedDocumentId: "b" }]);
    mocks.documentDelete.mockImplementationOnce(async () => {
      mocks.events.push("delete documents");
      return { count: 1 };
    });
    await deleteProject("user-1", { projectId: "p1" });
    const recheck = mocks.messageFind.mock.calls[1][0];
    expect(recheck.where).toMatchObject({ attachedDocumentId: { in: ["a", "b"] }, session: { userId: "user-1" } });
    expect(mocks.documentDelete.mock.calls[0][0].where.id).toEqual({ in: ["a"] });
    expect(mocks.events.indexOf("delete project")).toBeLessThan(mocks.events.indexOf("delete documents"));
    expect(mocks.removeFiles).toHaveBeenCalledWith([{ storageBucket: "documents", storagePath: "user-1/a.pdf" }]);
  });

  it("keeps a PDF another project also uses", async () => {
    mocks.documentFind.mockReset();
    mocks.documentFind.mockResolvedValueOnce([doc("shared", {}, { researchSources: 1 }), doc("mine")]).mockResolvedValueOnce([]);
    await deleteProject("user-1", { projectId: "p1" });
    expect(mocks.documentDelete).toHaveBeenCalledTimes(1);
    expect(mocks.documentDelete.mock.calls[0][0].where.id.in).toEqual(["mine"]);
  });

  it("keeps a PDF attached to a chat message outside this project", async () => {
    mocks.documentFind.mockReset();
    mocks.documentFind.mockResolvedValueOnce([doc("attached")]);
    mocks.messageFind.mockResolvedValueOnce([{ attachedDocumentId: "attached" }]);
    await deleteProject("user-1", { projectId: "p1" });
    expect(mocks.documentDelete).not.toHaveBeenCalled();
    expect(mocks.messageFind.mock.calls[0][0].where).toMatchObject({
      attachedDocumentId: { in: ["attached"] },
      session: { userId: "user-1", OR: [{ researchProjectId: null }, { researchProjectId: { not: "p1" } }] },
    });
  });

  it("rechecks the rule in the delete, and removes files only for rows actually deleted", async () => {
    mocks.documentFind.mockReset();
    mocks.documentFind.mockResolvedValueOnce([doc("a"), doc("b")]).mockResolvedValueOnce([{ id: "b" }]);
    mocks.documentDelete.mockResolvedValueOnce({ count: 1 });
    await deleteProject("user-1", { projectId: "p1" });
    expect(mocks.documentDelete.mock.calls[0][0].where).toMatchObject({
      id: { in: ["a", "b"] }, userId: "user-1", origin: { not: "LIBRARY" }, collectionId: null,
      researchSources: { none: {} }, chatSessions: { none: {} }, progressEvents: { none: {} },
      summary: { is: null }, flashcardSet: { is: null }, quizSet: { is: null },
    });
    expect(mocks.removeFiles).toHaveBeenCalledWith([{ storageBucket: "documents", storagePath: "user-1/a.pdf" }]);
  });

  it("still reports the project deleted when removing the stored files fails", async () => {
    mocks.documentFind.mockReset();
    mocks.documentFind.mockResolvedValueOnce([doc("only-here")]).mockResolvedValueOnce([]);
    mocks.removeFiles.mockRejectedValueOnce(new Error("storage down"));
    await expect(deleteProject("user-1", { projectId: "p1" })).resolves.toBe(true);
    expect(mocks.events.slice(0, 3)).toEqual(["delete project", "delete documents only-here", "commit"]);
  });

  it("deletes no documents and reports a miss for a project that is not the caller's", async () => {
    mocks.documentFind.mockReset();
    mocks.documentFind.mockResolvedValueOnce([doc("only-here")]);
    mocks.projectDelete.mockResolvedValueOnce({ count: 0 });
    await expect(deleteProject("user-1", { projectId: "p1" })).resolves.toBe(false);
    expect(mocks.documentDelete).not.toHaveBeenCalled();
    expect(mocks.removeFiles).not.toHaveBeenCalled();
  });
});

describe("finding documents that are already orphaned", () => {
  it("lists hidden documents nothing uses, across users, with their stored files", async () => {
    const db = {
      document: {
        findMany: vi.fn().mockResolvedValue([
          { ...doc("orphan"), userId: "u1", title: "Paper", createdAt: new Date("2026-12-06T00:00:00Z"), fileSizeBytes: 1000 },
          { ...doc("used", {}, { researchSources: 1 }), userId: "u1", title: "Used", createdAt: new Date(), fileSizeBytes: 1 },
          { ...doc("attached"), userId: "u2", title: "Chat file", createdAt: new Date(), fileSizeBytes: 1 },
        ]),
      },
      chatMessage: { findMany: vi.fn().mockResolvedValue([{ attachedDocumentId: "attached" }]) },
    };
    const found = await findOrphanedDocuments(db);
    expect(found.map((row: { id: string }) => row.id)).toEqual(["orphan"]);
    expect(db.document.findMany.mock.calls[0][0].where).toEqual({ origin: { not: "LIBRARY" } });
    expect(db.document.findMany.mock.calls[0][0].select._count.select.researchSources).toBe(true);
  });
});
