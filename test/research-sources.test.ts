import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DocumentExtractionStatus,
  ResearchSourceAccess,
  ResearchSourceOrigin,
  ResearchSourceState,
} from "@prisma/client";

// server/sources.ts — CRUD, triage, ordering, and the D5 cap.
//
// Per testing.md §2, ownership is asserted on the `where` clause rather than
// on the result: a query that fetched everything and filtered afterwards would
// pass a result-shaped assertion while leaking. The nested case is the one
// that gets missed, so every test here checks `userId` sits in the `where`
// directly and not behind `project: { userId }`.

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
  findFirst: vi.fn(),
  count: vi.fn(),
  create: vi.fn(),
  updateMany: vi.fn(),
  deleteMany: vi.fn(),
  aggregate: vi.fn(),
  transaction: vi.fn(),
  executeRaw: vi.fn(),
  finishPdfUpload: vi.fn(),
}));

// The upload pipeline reaches Supabase, which reads the public env at import.
// These tests cover the database half of the module; the upload wiring has its
// own tests, and standing the whole auth stack up here would test neither.
vi.mock("@/src/features/documents/server/uploads", () => ({
  finishPdfUpload: mocks.finishPdfUpload,
}));

vi.mock("@/src/lib/db/client", () => ({
  prisma: {
    researchSource: {
      findMany: mocks.findMany,
      findFirst: mocks.findFirst,
      count: mocks.count,
      create: mocks.create,
      updateMany: mocks.updateMany,
      deleteMany: mocks.deleteMany,
      aggregate: mocks.aggregate,
    },
    $transaction: mocks.transaction,
    $executeRaw: mocks.executeRaw,
  },
}));

import {
  applyExtractedMetadata,
  confirmMetadata,
  createManualSource,
  createSourceFromDocument,
  deleteSource,
  getSourceCardBlocker,
  listSources,
  readOwnedSource,
  refreshAccessTier,
  listSourceIdsNeedingCards,
  listSourcesNeedingCards,
  reorderSources,
  saveSourceCard,
  setTriage,
  updateSourceCard,
} from "@/src/features/research/server/sources";
import { MAX_SOURCES_PER_PROJECT } from "@/src/features/research/domain/limits";
import { CARD_RULES_VERSION } from "@/src/features/research/domain/source-card";

const manual = {
  title: "Teacher workload and burnout",
  authors: [{ family: "Reyes", given: "A." }],
  year: 2019,
  publication: "Philippine Journal of Education",
  doi: "",
  url: "",
  publisher: "",
  volume: "",
  issue: "",
  pages: "",
  abstract: "",
};

beforeEach(() => {
  for (const mock of Object.values(mocks)) {
    mock.mockReset();
  }
  mocks.findMany.mockResolvedValue([]);
  mocks.findFirst.mockResolvedValue(null);
  mocks.count.mockResolvedValue(0);
  mocks.create.mockResolvedValue({ id: "s1" });
  mocks.updateMany.mockResolvedValue({ count: 1 });
  mocks.deleteMany.mockResolvedValue({ count: 1 });
  mocks.aggregate.mockResolvedValue({ _max: { position: null } });
  mocks.transaction.mockResolvedValue([]);
});

describe("ownership on every read", () => {
  it("scopes the list to the caller, not to the project alone", async () => {
    await listSources("user-1", "p1");

    const { where } = mocks.findMany.mock.calls[0][0];
    expect(where).toEqual({ projectId: "p1", userId: "user-1" });
  });

  it("scopes a single source to the caller directly", async () => {
    await readOwnedSource("user-1", "s1");

    const { where } = mocks.findFirst.mock.calls[0][0];
    expect(where).toEqual({ id: "s1", userId: "user-1" });
  });

  it("never reaches ownership through the project relation", async () => {
    // `project: { userId }` would also be correct today and wrong the moment
    // a source can be moved between projects, or a project shared. Filtering
    // the row itself is the invariant the security model states.
    await listSources("user-1", "p1");
    await readOwnedSource("user-1", "s1");

    for (const call of [
      ...mocks.findMany.mock.calls,
      ...mocks.findFirst.mock.calls,
    ]) {
      expect(call[0].where).not.toHaveProperty("project");
      expect(call[0].where.userId).toBe("user-1");
    }
  });
});

describe("ownership on every write", () => {
  it("scopes triage to both source and user", async () => {
    await setTriage("user-1", {
      sourceId: "s1",
      state: ResearchSourceState.READ,
      relevance: 2,
      exclusionReason: "",
    });

    expect(mocks.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "s1", userId: "user-1" } }),
    );
  });

  it("scopes a delete to both source and user", async () => {
    await deleteSource("user-1", "s1");

    expect(mocks.deleteMany).toHaveBeenCalledWith({
      where: { id: "s1", userId: "user-1" },
    });
  });

  it("reports a miss rather than claiming a foreign source was written", async () => {
    mocks.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      setTriage("user-1", {
        sourceId: "s1",
        state: ResearchSourceState.READ,
        relevance: null,
        exclusionReason: "",
      }),
    ).resolves.toBe(false);
  });

  it("counts against the caller's own rows when checking the cap", async () => {
    await createManualSource("user-1", "p1", manual);

    const { where } = mocks.count.mock.calls[0][0];
    expect(where).toEqual({ projectId: "p1", userId: "user-1" });
  });
});

describe("the D5 cap", () => {
  it("refuses once the project holds fifty sources", async () => {
    mocks.count.mockResolvedValue(MAX_SOURCES_PER_PROJECT);

    const result = await createManualSource("user-1", "p1", manual);

    expect(result).toEqual({ ok: false, reason: "cap" });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("accepts the fiftieth", async () => {
    mocks.count.mockResolvedValue(MAX_SOURCES_PER_PROJECT - 1);

    const result = await createManualSource("user-1", "p1", manual);

    expect(result.ok).toBe(true);
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });

  it("applies to an uploaded source as well as a typed one", async () => {
    // The cap is about what a synthesis has to reason over, and an upload
    // counts the same as a manual entry.
    mocks.count.mockResolvedValue(MAX_SOURCES_PER_PROJECT);

    const result = await createSourceFromDocument("user-1", {
      projectId: "p1",
      documentId: "d1",
      title: "A paper",
      extractionStatus: DocumentExtractionStatus.READY,
    });

    expect(result).toEqual({ ok: false, reason: "cap" });
    expect(mocks.create).not.toHaveBeenCalled();
  });
});

describe("creating a manual source", () => {
  it("records it as manually entered and unverified", async () => {
    await createManualSource("user-1", "p1", manual);

    const { data } = mocks.create.mock.calls[0][0];
    expect(data.origin).toBe(ResearchSourceOrigin.MANUAL);
    // A citation nobody has confirmed renders as unconfirmed. A wrong
    // auto-filled citation is worse than a blank one, and the same holds for
    // one typed in a hurry.
    expect(data.metadataVerified).toBe(false);
  });

  it("has no document, so it derives metadata-only", async () => {
    await createManualSource("user-1", "p1", manual);

    const { data } = mocks.create.mock.calls[0][0];
    expect(data.access).toBe(ResearchSourceAccess.METADATA_ONLY);
    expect(data.documentId).toBeUndefined();
  });

  it("takes the first position in an empty project", async () => {
    await createManualSource("user-1", "p1", manual);

    const { data } = mocks.create.mock.calls[0][0];
    expect(data.position).toBe(0);
  });

  it("appends after the last source", async () => {
    mocks.aggregate.mockResolvedValue({ _max: { position: 6 } });

    await createManualSource("user-1", "p1", manual);

    const { data } = mocks.create.mock.calls[0][0];
    expect(data.position).toBe(7);
  });

  it("scopes the position lookup to the caller too", async () => {
    await createManualSource("user-1", "p1", manual);

    const { where } = mocks.aggregate.mock.calls[0][0];
    expect(where).toEqual({ projectId: "p1", userId: "user-1" });
  });
});

describe("creating a source from an uploaded document", () => {
  it("derives the tier rather than taking one", async () => {
    await createSourceFromDocument("user-1", {
      projectId: "p1",
      documentId: "d1",
      title: "A paper",
      extractionStatus: DocumentExtractionStatus.READY,
    });

    const { data } = mocks.create.mock.calls[0][0];
    expect(data.access).toBe(ResearchSourceAccess.FULL_TEXT);
    expect(data.origin).toBe(ResearchSourceOrigin.UPLOAD);
  });

  it("keeps a scanned PDF below full text", async () => {
    // Rule 3 of §2: an INSUFFICIENT extraction is never FULL_TEXT. The source
    // is still created, so the citation survives.
    await createSourceFromDocument("user-1", {
      projectId: "p1",
      documentId: "d1",
      title: "A scan",
      extractionStatus: DocumentExtractionStatus.INSUFFICIENT,
    });

    const { data } = mocks.create.mock.calls[0][0];
    expect(data.access).toBe(ResearchSourceAccess.METADATA_ONLY);
    expect(data.documentId).toBe("d1");
  });

  it("refuses to add the same document to one project twice", async () => {
    // The duplicate-hash case from §5's error states: the Document is reused
    // by the upload path, and a second source row pointing at it would put
    // the same paper in the reference list twice.
    mocks.findFirst.mockResolvedValue({ id: "existing" });

    const result = await createSourceFromDocument("user-1", {
      projectId: "p1",
      documentId: "d1",
      title: "A paper",
      extractionStatus: DocumentExtractionStatus.READY,
    });

    expect(result).toEqual({ ok: false, reason: "duplicate", sourceId: "existing" });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("looks for that duplicate scoped to the caller", async () => {
    await createSourceFromDocument("user-1", {
      projectId: "p1",
      documentId: "d1",
      title: "A paper",
      extractionStatus: DocumentExtractionStatus.READY,
    });

    const { where } = mocks.findFirst.mock.calls[0][0];
    expect(where).toEqual({ projectId: "p1", documentId: "d1", userId: "user-1" });
  });
});

describe("re-deriving the tier", () => {
  it("writes what access-tier.ts derives, never what it is handed", async () => {
    mocks.findFirst.mockResolvedValue({
      id: "s1",
      abstract: null,
      documentId: "d1",
      document: { extractionStatus: DocumentExtractionStatus.READY },
    });

    await refreshAccessTier("user-1", "s1");

    expect(mocks.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "s1", userId: "user-1" },
        data: { access: ResearchSourceAccess.FULL_TEXT },
      }),
    );
  });

  it("drops a source whose document went away", async () => {
    mocks.findFirst.mockResolvedValue({
      id: "s1",
      abstract: null,
      documentId: null,
      document: null,
    });

    await refreshAccessTier("user-1", "s1");

    const { data } = mocks.updateMany.mock.calls[0][0];
    expect(data.access).toBe(ResearchSourceAccess.METADATA_ONLY);
  });

  it("does nothing for a source that is not the caller's", async () => {
    mocks.findFirst.mockResolvedValue(null);

    await expect(refreshAccessTier("user-1", "s1")).resolves.toBe(false);
    expect(mocks.updateMany).not.toHaveBeenCalled();
  });
});

describe("reordering", () => {
  type Sql = { text: string; values: unknown[] };
  const sent = () => mocks.transaction.mock.calls[0][0] as Sql[];

  beforeEach(() => {
    // Each statement stays lazy, as Prisma's are, so the batch can be read.
    mocks.executeRaw.mockImplementation((sql: Sql) => sql);
    mocks.findMany.mockResolvedValue([
      { id: "s1", position: 0 },
      { id: "s2", position: 1 },
      { id: "s3", position: 2 },
    ]);
  });

  it("writes both position passes in one batched transaction", async () => {
    // §7: the transaction pooler makes the interactive callback form unsafe,
    // so this is the array form — a batched statement set, not a session.
    await reorderSources("user-1", "p1", ["s3", "s1", "s2"]);

    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(Array.isArray(mocks.transaction.mock.calls[0][0])).toBe(true);
    // Two set-based statements, however many sources move.
    expect(sent()).toHaveLength(2);
  });

  it("scopes each write to the caller and the project", async () => {
    await reorderSources("user-1", "p1", ["s2", "s1", "s3"]);

    expect(mocks.findMany.mock.calls[0][0].where).toEqual(
      expect.objectContaining({ userId: "user-1", projectId: "p1" }),
    );
    for (const statement of sent()) {
      expect(statement.text).toMatch(/"projectId" = \$\d+ AND s\."userId" = \$\d+/);
      expect(statement.values).toEqual(expect.arrayContaining(["p1", "user-1"]));
    }
  });

  it("parks all sources below zero before assigning contiguous final positions", async () => {
    await reorderSources("user-1", "p1", ["s3", "s1", "s2"]);

    const [park, final] = sent();
    expect(park.values.slice(0, 2)).toEqual([["s3", "s1", "s2"], [-1, -2, -3]]);
    expect(final.values.slice(0, 2)).toEqual([["s3", "s1", "s2"], [0, 1, 2]]);
  });

  it("writes only the sources that move, from their current positions", async () => {
    await reorderSources("user-1", "p1", ["s1", "s3", "s2"]);

    const [park, final] = sent();
    expect(park.values[0]).toEqual(["s3", "s2"]);
    expect(final.values.slice(0, 2)).toEqual([["s3", "s2"], [1, 2]]);
  });

  it("sends nothing when the order is already in place", async () => {
    await reorderSources("user-1", "p1", ["s1", "s2", "s3"]);

    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("does nothing when handed an empty order", async () => {
    await reorderSources("user-1", "p1", []);

    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it.each([
    ["leaves a source out", ["s1", "s2"]],
    ["repeats an id", ["s1", "s1", "s2"]],
    ["names a source that is not the project's", ["s1", "s2", "x9"]],
  ])("refuses an order that %s and writes nothing", async (_name, ids) => {
    await expect(reorderSources("user-1", "p1", ids)).resolves.toBe(false);

    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("reads every source of the project, not only the ones named", async () => {
    await reorderSources("user-1", "p1", ["s3", "s1", "s2"]);

    expect(mocks.findMany.mock.calls[0][0].where).toEqual({
      userId: "user-1",
      projectId: "p1",
    });
  });
});

describe("when a card cannot be generated", () => {
  it("names the scanned PDF as the reason", async () => {
    const blocker = getSourceCardBlocker({
      title: "A scan",
      documentId: "d1",
      access: ResearchSourceAccess.METADATA_ONLY,
      document: { extractionStatus: DocumentExtractionStatus.INSUFFICIENT },
    });

    expect(blocker).toContain("A scan");
    expect(blocker).toMatch(/scanned|image-only/i);
    expect(blocker).not.toMatch(/Gemini|configured/);
  });

  it("says extraction is still running rather than blaming the PDF", async () => {
    const blocker = getSourceCardBlocker({
      title: "A paper",
      documentId: "d1",
      access: ResearchSourceAccess.METADATA_ONLY,
      document: { extractionStatus: DocumentExtractionStatus.PENDING },
    });

    expect(blocker).toMatch(/still|pending|moment/i);
  });

  it("blocks a manually entered source, which has nothing to read", async () => {
    expect(
      getSourceCardBlocker({
        title: "A book",
        documentId: null,
        access: ResearchSourceAccess.METADATA_ONLY,
        document: null,
      }),
    ).toBeTruthy();
  });

  it("allows a source whose extraction produced text", async () => {
    expect(
      getSourceCardBlocker({
        title: "A paper",
        documentId: "d1",
        access: ResearchSourceAccess.FULL_TEXT,
        document: { extractionStatus: DocumentExtractionStatus.READY },
      }),
    ).toBeNull();
  });
});

describe("ownership on the entry points added since", () => {
  // testing.md §5 point 2: every server entry point taking a client-supplied
  // id needs one of these. These five arrived with the card and metadata work
  // and had none.

  /** The card as the caller read it. */
  const READ = { cardGeneratedAt: new Date("2026-12-20T00:00:00.000Z"), cardEditedAt: null };

  it("scopes saving a card to both source and user", async () => {
    await saveSourceCard("user-1", "s1", {
      value: { objective: "O" },
      provider: "GROQ" as never,
      model: "groq-test",
      degradedGrounding: true,
      partialRead: false,
    }, READ);

    expect(mocks.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "s1", userId: "user-1", ...READ } }),
    );
  });

  it("stamps a generated card with the rules it was built under (#99)", async () => {
    await saveSourceCard("user-1", "s1", {
      value: { objective: "O" },
      provider: "GROQ" as never,
      model: "groq-test",
      degradedGrounding: true,
      partialRead: false,
    }, READ);

    expect(mocks.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          sourceCard: { objective: "O", rulesVersion: CARD_RULES_VERSION },
        }),
      }),
    );
  });

  it("stores whether the card read only part of its paper", async () => {
    await saveSourceCard("user-1", "s1", {
      value: { objective: "O" },
      provider: "GROQ" as never,
      model: "groq-test",
      degradedGrounding: true,
      partialRead: true,
    }, READ);

    expect(mocks.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ cardPartialRead: true }),
      }),
    );
  });

  it("scopes a hand-corrected card to both source and user", async () => {
    await updateSourceCard("user-1", "s1", { objective: "O" }, READ);

    expect(mocks.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "s1", userId: "user-1", ...READ } }),
    );
  });

  it("keeps the partial-read flag through a hand correction", async () => {
    // Correcting what a card says does not read the middle of the paper the
    // model never saw, so the edit must not clear the warning about it.
    await updateSourceCard("user-1", "s1", { objective: "O" }, READ);

    const [{ data }] = mocks.updateMany.mock.calls.at(-1)!;
    expect(data).not.toHaveProperty("cardPartialRead");
  });

  it("scopes auto-filled metadata to both source and user, and only while unconfirmed and empty", async () => {
    await applyExtractedMetadata("user-1", "s1", {
      title: "A paper",
      authors: [],
      year: 2019,
      publication: "",
      doi: "",
    });

    expect(mocks.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: "s1",
          userId: "user-1",
          metadataVerified: false,
          year: null,
        }),
      }),
    );
  });

  it("scopes a confirmed citation to both source and user", async () => {
    await confirmMetadata("user-1", "s1", {
      title: "A paper",
      authors: [],
      year: 2019,
      publication: "",
      doi: "",
      url: "",
      publisher: "",
      volume: "",
      issue: "",
      pages: "",
      abstract: "",
    });

    expect(mocks.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "s1", userId: "user-1" } }),
    );
  });

  it("scopes the batch's candidate list to the caller", async () => {
    await listSourcesNeedingCards("user-1", "p1");

    const { where } = mocks.findMany.mock.calls[0][0];
    expect(where.userId).toBe("user-1");
    expect(where.projectId).toBe("p1");
    expect(where).not.toHaveProperty("project");
  });

  it("only offers the batch sources whose text can actually be read", async () => {
    // The count the confirmation shows has to be what will run. A scanned PDF
    // cannot have a card on the cheap path, so including it would overstate
    // the cost and then fail partway through.
    await listSourcesNeedingCards("user-1", "p1");

    const { where } = mocks.findMany.mock.calls[0][0];
    expect(where.document).toEqual({ extractionStatus: "READY" });
    expect(where.sourceCard).toBeDefined();
  });

  it("counts the batch's sources by the same rule, without reading any text", async () => {
    mocks.findMany.mockResolvedValue([{ id: "a" }, { id: "b" }]);

    expect(await listSourceIdsNeedingCards("user-1", "p1")).toEqual(["a", "b"]);
    await listSourcesNeedingCards("user-1", "p1");

    const [ids, full] = mocks.findMany.mock.calls.map(([args]) => args);
    expect(ids.select).toEqual({ id: true });
    expect(ids.where).toEqual(full.where);
  });
});
