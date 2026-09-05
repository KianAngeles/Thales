import { beforeEach, describe, expect, it, vi } from "vitest";
import { ResearchNoteKind } from "@prisma/client";

// server/notes.ts — the note store.
//
// The nested case is the one this file exists for. A note can be reached
// through its source, and a query that filtered on `source: { userId }` would
// look right, pass a result-shaped assertion, and hand back someone else's
// note the day a source is reachable by any other route. Every `where` here
// carries `userId` on the note row itself.

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
  findFirst: vi.fn(),
  create: vi.fn(),
  updateMany: vi.fn(),
  deleteMany: vi.fn(),
  aggregate: vi.fn(),
  sourceFindFirst: vi.fn(),
}));

vi.mock("@/src/lib/db/client", () => ({
  prisma: {
    researchNote: {
      findMany: mocks.findMany,
      findFirst: mocks.findFirst,
      create: mocks.create,
      updateMany: mocks.updateMany,
      deleteMany: mocks.deleteMany,
      aggregate: mocks.aggregate,
    },
    researchSource: { findFirst: mocks.sourceFindFirst },
  },
}));

import {
  createNote,
  deleteNote,
  listNotes,
  listNotesForSource,
  resolveNoteSource,
  updateNote,
} from "@/src/features/research/server/notes";

const note = {
  kind: ResearchNoteKind.IDEA,
  content: "The gap is that nobody has looked at Region IV-A.",
  pageRef: "",
  themeTag: "",
};

beforeEach(() => {
  for (const mock of Object.values(mocks)) {
    mock.mockReset();
  }
  mocks.findMany.mockResolvedValue([]);
  mocks.findFirst.mockResolvedValue(null);
  mocks.create.mockResolvedValue({ id: "n1" });
  mocks.updateMany.mockResolvedValue({ count: 1 });
  mocks.deleteMany.mockResolvedValue({ count: 1 });
  mocks.aggregate.mockResolvedValue({ _max: { position: null } });
  mocks.sourceFindFirst.mockResolvedValue({ id: "s1", projectId: "p1" });
});

describe("ownership on reads", () => {
  it("scopes a project's notes to the caller", async () => {
    await listNotes("user-1", "p1");

    expect(mocks.findMany.mock.calls[0][0].where).toEqual({
      projectId: "p1",
      userId: "user-1",
    });
  });

  it("scopes a source's notes to the caller on the note row itself", async () => {
    // The nested case. `source: { userId }` would be the natural way to write
    // this and the wrong one: it asks whether the source is the caller's, not
    // whether the note is.
    await listNotesForSource("user-1", "s1");

    const { where } = mocks.findMany.mock.calls[0][0];
    expect(where).toEqual({ sourceId: "s1", userId: "user-1" });
    expect(where).not.toHaveProperty("source");
  });
});

describe("ownership on writes", () => {
  it("scopes an update to both note and user", async () => {
    await updateNote("user-1", "n1", note);

    expect(mocks.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "n1", userId: "user-1" } }),
    );
  });

  it("scopes a delete to both note and user", async () => {
    await deleteNote("user-1", "n1");

    expect(mocks.deleteMany).toHaveBeenCalledWith({
      where: { id: "n1", userId: "user-1" },
    });
  });

  it("reports a miss rather than claiming a foreign note was written", async () => {
    mocks.updateMany.mockResolvedValue({ count: 0 });

    await expect(updateNote("user-1", "n1", note)).resolves.toBe(false);
  });
});

describe("attaching a note to a source", () => {
  it("checks the source is the caller's, on the source row", async () => {
    await resolveNoteSource("user-1", "p1", "s1");

    const { where } = mocks.sourceFindFirst.mock.calls[0][0];
    expect(where).toEqual({ id: "s1", projectId: "p1", userId: "user-1" });
  });

  it("refuses a source belonging to someone else", async () => {
    // Without this a forged sourceId hangs a note off a stranger's paper —
    // and the note itself would be perfectly well-formed and owner-scoped.
    mocks.sourceFindFirst.mockResolvedValue(null);

    await expect(resolveNoteSource("user-1", "p1", "s1")).resolves.toBeNull();
  });

  it("refuses a source in a different project of the caller's own", async () => {
    // Same owner, wrong project: the note would appear in a project whose
    // reference list has no such paper in it.
    mocks.sourceFindFirst.mockResolvedValue(null);

    await expect(resolveNoteSource("user-1", "p2", "s1")).resolves.toBeNull();
    expect(mocks.sourceFindFirst.mock.calls[0][0].where.projectId).toBe("p2");
  });

  it("is null when no source was named at all", async () => {
    // A free-standing IDEA or GAP is legitimate, and must not cost a query.
    await expect(resolveNoteSource("user-1", "p1", undefined)).resolves.toBeNull();
    expect(mocks.sourceFindFirst).not.toHaveBeenCalled();
  });
});

describe("creating a note", () => {
  it("stores it against the caller and the project", async () => {
    await createNote("user-1", "p1", { ...note, sourceId: null });

    const { data } = mocks.create.mock.calls[0][0];
    expect(data.userId).toBe("user-1");
    expect(data.projectId).toBe("p1");
  });

  it("appends after the last note", async () => {
    mocks.aggregate.mockResolvedValue({ _max: { position: 3 } });

    await createNote("user-1", "p1", { ...note, sourceId: null });

    expect(mocks.create.mock.calls[0][0].data.position).toBe(4);
  });

  it("scopes the position lookup to the caller", async () => {
    await createNote("user-1", "p1", { ...note, sourceId: null });

    expect(mocks.aggregate.mock.calls[0][0].where).toEqual({
      projectId: "p1",
      userId: "user-1",
    });
  });

  it("carries the page reference a highlight came with", async () => {
    await createNote("user-1", "p1", {
      ...note,
      kind: ResearchNoteKind.QUOTE,
      pageRef: "p. 12",
      sourceId: "s1",
    });

    const { data } = mocks.create.mock.calls[0][0];
    expect(data.pageRef).toBe("p. 12");
    expect(data.sourceId).toBe("s1");
  });
});
