import { beforeEach, describe, expect, it, vi } from "vitest";

// The export half of the standing obligation in docs/research/roadmap.md §2:
// a phase that adds a model touches `buildExport()` and the destructive
// actions in the same PR. Extending only the delete leaves a student's entire
// thesis missing from the file they downloaded to keep it — which is silent,
// and only discovered when they need the copy.
//
// `buildExport` is module-private, so this drives it through the route the way
// a browser does.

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
    requireApiUser: vi.fn(),
    checkRateLimit: vi.fn(),
  };
});

vi.mock("@/src/lib/db/client", () => ({
  prisma: {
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

vi.mock("@/src/lib/supabase/route-handler", () => ({
  applyResponseCookies: (_carrier: unknown, response: unknown) => response,
}));

import { GET } from "@/app/api/export/route";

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
  mocks.findMany.mockResolvedValue([]);
  mocks.findUnique.mockResolvedValue({ id: "user-1" });
  mocks.researchFindMany.mockResolvedValue([]);
  mocks.sourceFindMany.mockResolvedValue([]);
  mocks.noteFindMany.mockResolvedValue([]);
  mocks.artifactFindMany.mockResolvedValue([]);
  mocks.checkRateLimit.mockResolvedValue({ ok: true });
  mocks.requireApiUser.mockResolvedValue({
    ok: true,
    appUser: { id: "user-1", timeZone: "Asia/Manila" },
    response: {},
  });
});

describe("the account export", () => {
  it("carries the student's research projects", async () => {
    mocks.researchFindMany.mockResolvedValue([project]);

    const payload = await runExport();

    expect(payload.researchProjects).toEqual([project]);
  });

  it("reads projects owned by the caller and nobody else", async () => {
    await runExport();

    // Same rule as every other query in the file: the filter is in the `where`
    // clause, not applied to the rows afterwards.
    expect(mocks.researchFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: "user-1" },
        orderBy: { createdAt: "asc" },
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

  it("scopes both to the caller", async () => {
    await runExport();

    expect(mocks.sourceFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: "user-1" } }),
    );
    expect(mocks.noteFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: "user-1" } }),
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
    await runExport();

    expect(mocks.artifactFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: "user-1" } }),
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
