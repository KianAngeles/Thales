import { beforeEach, describe, expect, it, vi } from "vitest";

// The export half of the standing obligation in docs/research/roadmap.md §2:
// a phase that adds a model touches `buildExport()` and the destructive
// actions in the same PR. Extending only the delete leaves a student's entire
// thesis missing from the file they downloaded to keep it — which is silent,
// and only discovered when they need the copy.
//
// What is exported is private to the route, so this drives it the way a browser
// does. The rows are doubles here; test/exports-in-pieces.test.ts compares the
// whole file with the old one on the real schema.

const mocks = vi.hoisted(() => {
  const findMany = vi.fn();
  const findUnique = vi.fn();

  return {
    findMany,
    findUnique,
    // The models that were already exported share one spy — this file is not
    // here to re-test them. Built inside vi.hoisted because a vi.mock factory
    // runs before any top-level const in this file exists.
    model: { findMany, findUnique },
    // Research gets its own, so an assertion about its `where` clause is
    // actually about its query rather than passing on a neighbour's.
    researchFindMany: vi.fn(),
    sourceFindMany: vi.fn(),
    noteFindMany: vi.fn(),
    artifactFindMany: vi.fn(),
    sectionFindMany: vi.fn(),
    flagFindMany: vi.fn(),
    queryRaw: vi.fn(),
    requireApiUser: vi.fn(),
    checkRateLimit: vi.fn(),
  };
});

vi.mock("@/src/lib/db/client", () => ({
  prisma: {
    $queryRaw: mocks.queryRaw,
    user: mocks.model,
    userPreference: mocks.model,
    collection: mocks.model,
    document: mocks.model,
    summary: mocks.model,
    flashcardSet: mocks.model,
    quizSet: mocks.model,
    chatSession: mocks.model,
    progressEvent: mocks.model,
    usagePeriod: mocks.model,
    researchProject: { findMany: mocks.researchFindMany },
    researchSource: { findMany: mocks.sourceFindMany },
    researchNote: { findMany: mocks.noteFindMany },
    researchArtifact: { findMany: mocks.artifactFindMany },
    researchSection: { findMany: mocks.sectionFindMany },
    chatReplyFlag: { findMany: mocks.flagFindMany },
  },
}));

vi.mock("@/src/server/guards/require-api-user", () => ({
  requireApiUser: mocks.requireApiUser,
}));

vi.mock("@/src/server/guards/rate-limit", () => ({
  checkRateLimit: mocks.checkRateLimit,
  rateLimits: { export: { limit: 3, windowMs: 1000 } },
  retryAfterSeconds: () => 60,
}));

import { Prisma } from "@prisma/client";
import { GET } from "@/app/api/export/route";

/** The list of ids a table's records are read by: here, of whatever its double holds. */
const doubles: Record<string, { getMockImplementation(): (() => unknown) | undefined }> = {
  ResearchProject: mocks.researchFindMany,
  ResearchSource: mocks.sourceFindMany,
  ResearchNote: mocks.noteFindMany,
  ResearchArtifact: mocks.artifactFindMany,
  ResearchSection: mocks.sectionFindMany,
  ChatReplyFlag: mocks.flagFindMany,
};
const indexes = () => mocks.queryRaw.mock.calls.map(([strings, ...values]) => Prisma.sql(strings, ...values));

async function readIds(strings: TemplateStringsArray, ...values: Prisma.Sql[]) {
  const table = /FROM "(\w+)" whole/.exec(Prisma.sql(strings, ...values).sql)![1]!;
  const rows = (await doubles[table]?.getMockImplementation()?.() ?? []) as { id: string }[];
  return rows.map(({ id }) => ({ id, bytes: 100, at: "", then: 0, parentId: null, parentAt: null }));
}

const project = {
  id: "p1",
  title: "Teacher workload and burnout",
  phase: "QUESTION",
  citationStyle: "APA7",
  userId: "user-1",
};

async function runExport() {
  const response = await GET({} as never);

  return response.json();
}

beforeEach(() => {
  mocks.findMany.mockReset();
  mocks.findUnique.mockReset();
  mocks.researchFindMany.mockReset();
  mocks.sourceFindMany.mockReset();
  mocks.noteFindMany.mockReset();
  mocks.artifactFindMany.mockReset();
  mocks.sectionFindMany.mockReset();
  mocks.flagFindMany.mockReset();
  mocks.queryRaw.mockReset().mockImplementation(readIds);
  mocks.findMany.mockResolvedValue([]);
  mocks.findUnique.mockResolvedValue({ id: "user-1" });
  mocks.researchFindMany.mockResolvedValue([]);
  mocks.sourceFindMany.mockResolvedValue([]);
  mocks.noteFindMany.mockResolvedValue([]);
  mocks.artifactFindMany.mockResolvedValue([]);
  mocks.sectionFindMany.mockResolvedValue([]);
  mocks.flagFindMany.mockResolvedValue([]);
  mocks.checkRateLimit.mockResolvedValue({ ok: true });
  mocks.requireApiUser.mockResolvedValue({
    ok: true,
    appUser: { id: "user-1", timeZone: "Asia/Manila" },
    finalizeResponse: (response: unknown) => response,
  });
});

describe("the account export", () => {
  it("carries the student's research projects", async () => {
    mocks.researchFindMany.mockResolvedValue([project]);

    const payload = await runExport();

    expect(payload.researchProjects).toEqual([project]);
  });

  it("reads projects owned by the caller and nobody else", async () => {
    mocks.researchFindMany.mockResolvedValue([project]);
    await runExport();

    // The filter is in the `where` clause, not applied to the rows afterwards:
    // for the lists of ids, and again for the records.
    expect(indexes()).toHaveLength(20);
    for (const { sql, values } of indexes()) {
      expect(sql).toMatch(/WHERE [tp]\."userId" = /);
      expect(values).toContain("user-1");
    }
    expect(mocks.researchFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: "user-1", id: { in: ["p1"] } },
      }),
    );
  });

  it("still exports an account that has never opened Research", async () => {
    const payload = await runExport();

    // An empty array rather than a missing key: a reader checking
    // `researchProjects.length` should not have to guess whether the feature
    // was absent or the export was truncated.
    expect(payload.researchProjects).toEqual([]);
  });
});

describe("sources and notes are in the export too", () => {
  const source = {
    id: "s1",
    title: "Teacher workload and burnout",
    projectId: "p1",
    access: "FULL_TEXT",
    sourceCard: { objective: "Whether workload predicts burnout." },
  };

  const note = {
    id: "n1",
    kind: "QUOTE",
    content: "Workload correlated with exhaustion.",
    pageRef: "p. 12",
    sourceId: "s1",
    // R4. Which section the student filed it under, which is part of their plan
    // and not reconstructable from anything else in the file.
    sectionId: "sec1",
  };

  it("includes the sources", async () => {
    mocks.sourceFindMany.mockResolvedValue([source]);

    const payload = await runExport();

    expect(payload.researchSources).toEqual([source]);
  });

  it("includes the notes, which are the student's own words", async () => {
    // The one part of a research project nothing else can reconstruct. A
    // card can be regenerated; a note written at 2am cannot.
    mocks.noteFindMany.mockResolvedValue([note]);

    const payload = await runExport();

    expect(payload.researchNotes).toEqual([note]);
  });

  it("carries which section a note was filed under", async () => {
    // Whole rows, so this rides along — asserted because it is part of the
    // student's plan rather than of their text, and an export that dropped it
    // would hand back the notes with the filing lost.
    mocks.noteFindMany.mockResolvedValue([note]);

    expect((await runExport()).researchNotes[0].sectionId).toBe("sec1");
  });

  it("scopes both to the caller", async () => {
    mocks.sourceFindMany.mockResolvedValue([source]);
    mocks.noteFindMany.mockResolvedValue([note]);
    await runExport();

    expect(mocks.sourceFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: "user-1", id: { in: ["s1"] } } }),
    );
    expect(mocks.noteFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: "user-1", id: { in: ["n1"] } } }),
    );
  });

  it("carries the cached card, not just the citation", async () => {
    // The card is the structured read the student paid a generation for.
    // Exporting the source row without it would hand back the reference list
    // and drop the reading.
    mocks.sourceFindMany.mockResolvedValue([source]);

    const payload = await runExport();

    expect(payload.researchSources[0]).toHaveProperty("sourceCard");
  });

  it("returns empty arrays rather than omitting the keys", async () => {
    const payload = await runExport();

    expect(payload.researchSources).toEqual([]);
    expect(payload.researchNotes).toEqual([]);
  });
});

describe("synthesis artifacts are in the export", () => {
  const artifact = {
    id: "a1",
    kind: "THEME_MAP",
    projectId: "p1",
    content: { themes: [{ name: "Workload", claims: [] }] },
    sourceIds: ["s1", "s2", "s3"],
    generationCount: 1,
  };

  it("includes them", async () => {
    mocks.artifactFindMany.mockResolvedValue([artifact]);

    expect((await runExport()).researchArtifacts).toEqual([artifact]);
  });

  it("scopes them to the caller", async () => {
    mocks.artifactFindMany.mockResolvedValue([artifact]);
    await runExport();

    expect(mocks.artifactFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: "user-1", id: { in: ["a1"] } } }),
    );
  });

  it("carries sourceIds, which is what says what it was built from", async () => {
    // Without it the export hands back an analysis with no way to tell which
    // papers produced it — the one fact that cannot be reconstructed later.
    mocks.artifactFindMany.mockResolvedValue([artifact]);

    expect((await runExport()).researchArtifacts[0].sourceIds).toEqual([
      "s1",
      "s2",
      "s3",
    ]);
  });

  it("returns an empty array rather than omitting the key", async () => {
    expect((await runExport()).researchArtifacts).toEqual([]);
  });
});

describe("the outline is in the export", () => {
  const section = {
    id: "sec1",
    slot: "rrl",
    title: "Review of Related Literature",
    order: 1,
    projectId: "p1",
    wordTarget: 3000,
    brief: {
      purpose: "Organise the literature by theme.",
      argument: "The field disagrees about measurement [S1].",
      literaturePoints: [
        { text: "Two studies use different instruments.", sourceIds: ["s1"], kind: "finding" },
      ],
      packSourceIds: ["s1", "s2"],
      generic: false,
    },
    sources: [{ id: "s1" }, { id: "s2" }],
  };

  it("includes the sections", async () => {
    mocks.sectionFindMany.mockResolvedValue([section]);

    expect((await runExport()).researchSections).toEqual([section]);
  });

  it("scopes them to the caller", async () => {
    mocks.sectionFindMany.mockResolvedValue([section]);
    await runExport();

    expect(mocks.sectionFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: "user-1", id: { in: ["sec1"] } } }),
    );
  });

  it("carries the brief, which is the plan the paper is written to", async () => {
    // A section row without its brief is a heading. The brief is what the
    // student spent a generation on and then corrected by hand.
    mocks.sectionFindMany.mockResolvedValue([section]);

    const exported = (await runExport()).researchSections[0];

    expect(exported.brief.argument).toContain("[S1]");
    expect(exported.brief.literaturePoints).toHaveLength(1);
  });

  it("carries packSourceIds, so a marker in the brief can still be resolved", async () => {
    // The same reasoning as an artifact's sourceIds: `[S1]` is a position in a
    // prompt, and without the pack order an exported brief's markers point at
    // nothing.
    mocks.sectionFindMany.mockResolvedValue([section]);

    expect(
      (await runExport()).researchSections[0].brief.packSourceIds,
    ).toEqual(["s1", "s2"]);
  });

  it("carries the source assignments as ids", async () => {
    // Ids rather than whole rows: the papers are already in researchSources, and
    // embedding them per section would multiply the file by how many sections
    // each one supports.
    mocks.sectionFindMany.mockResolvedValue([section]);

    expect((await runExport()).researchSections[0].sources).toEqual([
      { id: "s1" },
      { id: "s2" },
    ]);
  });

  it("orders them so the outline reads top to bottom", async () => {
    // An export whose sections arrived in insertion order would hand back a
    // plan in the order it was edited rather than the order it is written in.
    await runExport();

    const outline = indexes().find(({ sql }) => sql.includes('"ResearchSection" whole'))!;
    expect(outline.sql).toContain('ORDER BY t."projectId", t."order"');
    // Read at once: a part that is moved meanwhile must not appear twice.
    expect(outline.sql).not.toContain("LIMIT");
  });

  it("returns an empty array rather than omitting the key", async () => {
    expect((await runExport()).researchSections).toEqual([]);
  });
});

describe("the writing is in the export", () => {
  // R5-8 puts a student's prose in the editor. Both columns, and the record of
  // where the AI's came from, are study data the export must carry — apart, as
  // they are stored, so the file says which words were whose.
  const written = {
    id: "sec1",
    slot: "introduction",
    title: "Introduction",
    order: 0,
    projectId: "p1",
    wordTarget: 1200,
    brief: null,
    studentContent: "My own words [@s1], kept as typed [@gone].  ",
    aiContent: "The AI's words [@s2].",
    assistMode: "DRAFT",
    aiContentMode: "DRAFT",
    aiStrongestMode: "DRAFT",
    aiFirstUsedAt: "2026-10-12T09:00:00.000Z",
    aiPackSourceIds: ["s2"],
    sources: [{ id: "s1" }, { id: "s2" }],
  };

  it("carries both columns and their provenance, each in its own field", async () => {
    mocks.sectionFindMany.mockResolvedValue([written]);

    const exported = (await runExport()).researchSections[0];

    expect(exported.studentContent).toBe(written.studentContent);
    expect(exported.aiContent).toBe(written.aiContent);
    expect(exported).toMatchObject({
      aiContentMode: "DRAFT",
      aiStrongestMode: "DRAFT",
      aiFirstUsedAt: "2026-10-12T09:00:00.000Z",
    });
  });

  it("reads every column of a section, so no draft column can be left behind", async () => {
    // `include` keeps every scalar; a `select` would drop any column it did not
    // name, and the export would read as complete when it was not.
    mocks.sectionFindMany.mockResolvedValue([written]);
    await runExport();

    const query = mocks.sectionFindMany.mock.calls[0][0];

    expect(query.select).toBeUndefined();
    expect(query.include).toEqual({ sources: { select: { id: true } } });
  });
});

describe("flagged chat replies are in the export", () => {
  // Thales keeps a flagged reply, the question and the note so it can learn from
  // mistakes. The student is owed a copy of what is kept about them, and only of
  // their own: the row carries no ids, no userId, no provider, no sourceIds.
  const flag = {
    reason: "WRONG_PAPER",
    note: "Check page 4",
    question: "What does Smith say?",
    replyText: "Smith says X.",
    model: "m",
    createdAt: "2026-12-01T09:00:00.000Z",
  };

  it("includes the caller's flags under chatReplyFlags", async () => {
    mocks.flagFindMany.mockResolvedValue([{ id: "f1", ...flag }]);

    expect((await runExport()).chatReplyFlags).toEqual([flag]);
  });

  it("reads only the caller's flags, newest first, and only the agreed fields", async () => {
    // The filter lives in the `where` clause, so another user's flag never
    // leaves the database; the `select` keeps the provider and source ids out,
    // and the id it is found by isn't written (see the test above).
    mocks.flagFindMany.mockResolvedValue([{ id: "f1", ...flag }]);
    await runExport();

    expect(indexes().find(({ sql }) => sql.includes('"ChatReplyFlag" whole'))!.sql).toContain('ORDER BY t."createdAt" DESC');

    expect(mocks.flagFindMany).toHaveBeenCalledWith({
      where: { userId: "user-1", id: { in: ["f1"] } },
      select: {
        id: true,
        reason: true,
        note: true,
        question: true,
        replyText: true,
        model: true,
        createdAt: true,
      },
    });
  });

  it("returns an empty array, not a missing key, when the user has no flags", async () => {
    // That a deleted chat takes its flags with it is pinned in
    // chat-flag-cascade.test.ts; this only covers the shape of an empty export.
    mocks.flagFindMany.mockResolvedValue([]);

    expect((await runExport()).chatReplyFlags).toEqual([]);
  });
});
