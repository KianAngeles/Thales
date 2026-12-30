import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import type { Prisma } from "@prisma/client";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// The priced AI details step. It runs only from these actions, after a shown
// price, and what it charges can never exceed that price.

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  revalidatePath: vi.fn(),
  findMany: vi.fn(),
  executeRaw: vi.fn(),
  applyExtractedMetadata: vi.fn(),
  refreshAccessTier: vi.fn(),
  extractSourceMetadata: vi.fn(),
  readPreferences: vi.fn(),
  runMetered: vi.fn(),
  estimateGeneration: vi.fn(),
  readOwnedProject: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/src/lib/db/client", () => ({
  prisma: {
    researchSource: { findMany: mocks.findMany },
    $executeRaw: mocks.executeRaw,
  },
}));
vi.mock("@/src/server/auth/session", () => ({
  requireOnboardedAppUser: mocks.requireUser,
}));
vi.mock("@/src/features/research/server/projects", () => ({
  readOwnedProject: mocks.readOwnedProject,
}));
vi.mock("@/src/features/research/server/sources", () => ({
  applyExtractedMetadata: mocks.applyExtractedMetadata,
  refreshAccessTier: mocks.refreshAccessTier,
}));
vi.mock("@/src/features/research/server/metadata-extraction", () => ({
  extractSourceMetadata: mocks.extractSourceMetadata,
}));
vi.mock("@/src/features/settings/server/read", () => ({
  readPreferences: mocks.readPreferences,
}));
vi.mock("@/src/features/usage/domain/estimates", () => ({
  estimateGeneration: mocks.estimateGeneration,
}));
vi.mock("@/src/features/usage/server/meter", async () => {
  const actual = await vi.importActual<typeof import("@/src/features/usage/server/meter")>(
    "@/src/features/usage/server/meter",
  );
  return { ...actual, runMetered: mocks.runMetered };
});

import {
  fillAiDetailsAction,
  quoteAiDetailsAction,
} from "@/src/features/research/actions/ai-source-details";
import {
  AI_DETAILS_CLAIM_MS,
  claimAiDetails,
  releaseAiDetailsClaim,
} from "@/src/features/research/server/ai-source-details";
import { MAX_SOURCES_PER_PROJECT } from "@/src/features/research/domain/limits";
import { JobOutOfTimeError } from "@/src/lib/ai/job-deadline";
import { UsageLimitError } from "@/src/features/usage/server/meter";
import { prepareProjectReview } from "@/src/features/research/server/readiness";

const PER_SOURCE = 4;

function row(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    title: `${id}.pdf`,
    authors: null,
    year: null,
    doi: null,
    document: { extractedText: "Some paper text.", extractionStatus: "READY" },
    ...overrides,
  };
}

function fillForm(sourceIds: string[], quotedCredits: number, projectId = "p1") {
  const form = new FormData();
  form.set("projectId", projectId);
  for (const id of sourceIds) form.append("sourceId", id);
  form.set("quotedCredits", String(quotedCredits));
  return form;
}

function limitError() {
  return new UsageLimitError(
    {
      resetsAt: new Date(Date.now() + 3_600_000).toISOString(),
      remainingCredits: 0,
    } as never,
    "geminiRequests",
    PER_SOURCE,
    "Google's free AI is used up for today. Try again after 4:00 PM.",
  );
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.requireUser.mockResolvedValue({ id: "user-1", timeZone: "Asia/Manila" });
  mocks.readOwnedProject.mockResolvedValue({ id: "p1", archivedAt: null });
  mocks.findMany.mockResolvedValue([row("s1"), row("s2")]);
  mocks.executeRaw.mockResolvedValue(1);
  mocks.estimateGeneration.mockReturnValue({ credits: PER_SOURCE });
  mocks.readPreferences.mockResolvedValue({ preferredProvider: "GROQ" });
  mocks.applyExtractedMetadata.mockResolvedValue(true);
  mocks.refreshAccessTier.mockResolvedValue(true);
  mocks.extractSourceMetadata.mockResolvedValue({
    title: "Teacher workload",
    authors: [{ family: "Reyes", given: "A." }],
    year: 2019,
    publication: "Journal",
    doi: "",
    metadataVerified: false,
  });
  mocks.runMetered.mockImplementation(async (_options: unknown, work: () => unknown) => ({
    value: await work(),
    usage: {},
  }));
});

describe("quoting the AI details step", () => {
  it("is the number of eligible sources times the per-source estimate", async () => {
    const quote = await quoteAiDetailsAction({ projectId: "p1", sourceIds: ["s1", "s2"] });

    expect(quote).toEqual({ credits: 2 * PER_SOURCE, sourceIds: ["s1", "s2"] });
    expect(mocks.estimateGeneration).toHaveBeenCalledWith({ documents: [], structured: true });
  });

  it("asks only for the caller's sources in that project, still unconfirmed", async () => {
    await quoteAiDetailsAction({ projectId: "p1", sourceIds: ["s1", "other-users"] });

    expect(mocks.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: { in: ["s1", "other-users"] },
          userId: "user-1",
          projectId: "p1",
          metadataVerified: false,
        }),
      }),
    );
  });

  it("drops sources that already have authors, a year or a DOI, or no readable text", async () => {
    mocks.findMany.mockResolvedValue([
      row("s1"),
      row("has-authors", { authors: [{ family: "Reyes", given: "A." }] }),
      row("has-year", { year: 2020 }),
      row("has-doi", { doi: "10.1000/x" }),
      row("no-text", { document: { extractedText: "  ", extractionStatus: "READY" } }),
      row("no-document", { document: null }),
      row("empty-authors", { authors: [] }),
    ]);

    const quote = await quoteAiDetailsAction({
      projectId: "p1",
      sourceIds: ["s1", "has-authors", "has-year", "has-doi", "no-text", "no-document", "empty-authors"],
    });

    expect(quote).toEqual({ credits: 2 * PER_SOURCE, sourceIds: ["s1", "empty-authors"] });
  });

  it("says so when nothing is eligible", async () => {
    mocks.findMany.mockResolvedValue([]);

    const quote = await quoteAiDetailsAction({ projectId: "p1", sourceIds: ["s1"] });

    expect(quote).toHaveProperty("message");
  });
});

describe("filling in details with AI", () => {
  it("fills every eligible source, each metered once at its share", async () => {
    const state = await fillAiDetailsAction({}, fillForm(["s1", "s2"], 2 * PER_SOURCE));

    expect(state.filled).toBe(2);
    expect(mocks.runMetered).toHaveBeenCalledTimes(2);
    for (const [options] of mocks.runMetered.mock.calls) {
      expect(options).toMatchObject({
        userId: "user-1",
        feature: "RESEARCH_SOURCE_METADATA",
        estimate: { credits: PER_SOURCE },
        storeChargedCredits: true,
        waiveOnFailure: true,
      });
    }
    expect(mocks.applyExtractedMetadata).toHaveBeenCalledTimes(2);
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/research/p1");
  });

  it("re-derives the access tier after the metadata pass", async () => {
    mocks.findMany.mockResolvedValue([row("s1")]);

    await fillAiDetailsAction({}, fillForm(["s1"], PER_SOURCE));

    expect(mocks.refreshAccessTier).toHaveBeenCalledWith("user-1", "s1");
  });

  it("runs one source at a time", async () => {
    let running = 0;
    let peak = 0;
    mocks.runMetered.mockImplementation(async (_options: unknown, work: () => unknown) => {
      running += 1;
      peak = Math.max(peak, running);
      const value = await work();
      running -= 1;
      return { value, usage: {} };
    });

    await fillAiDetailsAction({}, fillForm(["s1", "s2"], 2 * PER_SOURCE));

    expect(peak).toBe(1);
  });

  it("returns the new price and runs nothing when the estimate is above the quote", async () => {
    mocks.findMany.mockResolvedValue([row("s1"), row("s2"), row("s3")]);

    const state = await fillAiDetailsAction({}, fillForm(["s1", "s2", "s3"], 2 * PER_SOURCE));

    expect(state).toEqual({ message: "The price changed. Check it and try again.", quote: 3 * PER_SOURCE });
    expect(mocks.runMetered).not.toHaveBeenCalled();
    expect(mocks.extractSourceMetadata).not.toHaveBeenCalled();
  });

  it.each([undefined, "", "-5", "1e9", "Infinity", "abc", "0"])("runs nothing for a shown price of %j", async (shown) => {
    const form = fillForm(["s1", "s2"], 0);
    if (shown === undefined) form.delete("quotedCredits");
    else form.set("quotedCredits", shown);

    expect(await fillAiDetailsAction({}, form)).toMatchObject({ quote: 2 * PER_SOURCE });
    expect(mocks.executeRaw).not.toHaveBeenCalled();
    expect(mocks.runMetered).not.toHaveBeenCalled();
  });

  it("skips a source confirmed after the quote and never charges above the quote", async () => {
    // s2 was confirmed by hand after the price was shown, so it no longer
    // comes back as eligible.
    mocks.findMany.mockResolvedValue([row("s1")]);

    const state = await fillAiDetailsAction({}, fillForm(["s1", "s2"], 2 * PER_SOURCE));

    expect(state.filled).toBe(1);
    expect(mocks.runMetered).toHaveBeenCalledTimes(1);
    expect(mocks.applyExtractedMetadata).toHaveBeenCalledTimes(1);
    expect(mocks.applyExtractedMetadata).toHaveBeenCalledWith("user-1", "s1", expect.anything());
  });

  it("re-checks each source right before it runs, so one confirmed mid-run is not charged or overwritten", async () => {
    // The first read (the quote) sees both; by the time s2's turn comes the
    // student has confirmed it.
    mocks.findMany
      .mockResolvedValueOnce([row("s1"), row("s2")])
      .mockResolvedValueOnce([row("s1")])
      .mockResolvedValueOnce([]);

    const state = await fillAiDetailsAction({}, fillForm(["s1", "s2"], 2 * PER_SOURCE));

    expect(state.filled).toBe(1);
    expect(mocks.runMetered).toHaveBeenCalledTimes(1);
    expect(mocks.applyExtractedMetadata).toHaveBeenCalledTimes(1);
    expect(mocks.applyExtractedMetadata).toHaveBeenCalledWith("user-1", "s1", expect.anything());
  });

  it("does not count a source whose guarded write matched nothing", async () => {
    mocks.applyExtractedMetadata.mockResolvedValueOnce(false);

    const state = await fillAiDetailsAction({}, fillForm(["s1", "s2"], 2 * PER_SOURCE));

    expect(state.filled).toBe(1);
    expect(mocks.refreshAccessTier).toHaveBeenCalledTimes(1);
  });

  it("refuses another user's source: nothing runs, nothing is charged", async () => {
    mocks.findMany.mockResolvedValue([]);

    const state = await fillAiDetailsAction({}, fillForm(["not-mine"], PER_SOURCE));

    expect(state.filled ?? 0).toBe(0);
    expect(state.message).toBeTruthy();
    expect(mocks.runMetered).not.toHaveBeenCalled();
    expect(mocks.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ userId: "user-1" }) }),
    );
  });

  it("stops at a usage limit and reports how many were filled", async () => {
    mocks.runMetered
      .mockImplementationOnce(async (_options: unknown, work: () => unknown) => ({
        value: await work(),
        usage: {},
      }))
      .mockRejectedValueOnce(limitError());

    const state = await fillAiDetailsAction({}, fillForm(["s1", "s2"], 2 * PER_SOURCE));

    expect(state.filled).toBe(1);
    expect(state.message).toContain("Google's free AI is used up for today.");
    expect(mocks.runMetered).toHaveBeenCalledTimes(2);
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/research/p1");
  });

  it.each([
    [["s1", "s2", "s3"], "There wasn't enough time for 2 papers. You weren't charged for them. You can fill them in later."],
    [["s1", "s2"], "There wasn't enough time for 1 paper. You weren't charged for it. You can fill it in later."],
  ])("keeps what was filled when the time is up, and says how many are left: %j", async (ids, message) => {
    mocks.findMany.mockResolvedValue(ids.map((id) => row(id)));
    mocks.runMetered
      .mockImplementationOnce(async (_options: unknown, work: () => unknown) => ({ value: await work(), usage: {} }))
      .mockRejectedValue(new JobOutOfTimeError());

    expect(await fillAiDetailsAction({}, fillForm(ids, ids.length * PER_SOURCE))).toEqual({ filled: 1, message });
    expect(mocks.runMetered).toHaveBeenCalledTimes(2);
    // One time for the whole request, not one for each paper.
    const [first, second] = mocks.runMetered.mock.calls.map(([options]) => (options as { startedAt: number }).startedAt);
    expect(first).toEqual(expect.any(Number));
    expect(second).toBe(first);
  });

  it("doesn't say the whole run was free when a paper was read and had no details", async () => {
    mocks.extractSourceMetadata.mockResolvedValueOnce(null);
    mocks.runMetered
      .mockImplementationOnce(async (_options: unknown, work: () => unknown) => ({ value: await work(), usage: {} }))
      .mockRejectedValue(new JobOutOfTimeError());

    expect(await fillAiDetailsAction({}, fillForm(["s1", "s2"], 2 * PER_SOURCE))).toEqual({
      filled: 0, message: "There wasn't enough time for 1 paper. You weren't charged for it. You can fill it in later.",
    });
  });

  it("says the usual sentence when the time was up before the first paper", async () => {
    mocks.runMetered.mockRejectedValue(new JobOutOfTimeError());
    expect(await fillAiDetailsAction({}, fillForm(["s1", "s2"], 2 * PER_SOURCE))).toEqual({
      filled: 0, message: "That took too long, so it was stopped. You weren't charged. Try again in a moment.",
    });
    expect(mocks.runMetered).toHaveBeenCalledOnce();
  });

  it("carries on past a source the AI could not read", async () => {
    mocks.extractSourceMetadata.mockRejectedValueOnce(new Error("provider blip"));

    const state = await fillAiDetailsAction({}, fillForm(["s1", "s2"], 2 * PER_SOURCE));

    expect(state.filled).toBe(1);
  });
});

describe("what a paper costs", () => {
  /** Runs the work as the meter does, and says how each run ended: free only when it throws. */
  function watchRuns() {
    const ended: string[] = [];
    mocks.runMetered.mockImplementation(async (_options: unknown, work: () => Promise<unknown>) => {
      try {
        const value = await work();
        ended.push("charged");
        return { value, usage: {} };
      } catch (error) {
        ended.push("free");
        throw error;
      }
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    return ended;
  }

  it("is nothing when the AI fails, and the next paper still runs", async () => {
    const ended = watchRuns();
    mocks.extractSourceMetadata.mockRejectedValueOnce(new Error("provider blip"));

    expect((await fillAiDetailsAction({}, fillForm(["s1", "s2"], 2 * PER_SOURCE))).filled).toBe(1);
    expect(ended).toEqual(["free", "charged"]);
  });

  it("is nothing when the details can't be saved", async () => {
    const ended = watchRuns();
    mocks.applyExtractedMetadata.mockRejectedValueOnce(new Error("database down"));

    expect((await fillAiDetailsAction({}, fillForm(["s1", "s2"], 2 * PER_SOURCE))).filled).toBe(1);
    expect(ended).toEqual(["free", "charged"]);
  });

  it("is still charged when the AI finds nothing, or the student confirmed it meanwhile", async () => {
    const ended = watchRuns();
    mocks.extractSourceMetadata.mockResolvedValueOnce(null);
    mocks.applyExtractedMetadata.mockResolvedValueOnce(false);

    expect((await fillAiDetailsAction({}, fillForm(["s1", "s2"], 2 * PER_SOURCE))).filled).toBe(0);
    expect(ended).toEqual(["charged", "charged"]);
  });

  it("is charged, and counted as filled, when only the access tier fails after the save", async () => {
    const ended = watchRuns();
    mocks.refreshAccessTier.mockRejectedValue(new Error("database down"));

    expect((await fillAiDetailsAction({}, fillForm(["s1", "s2"], 2 * PER_SOURCE))).filled).toBe(2);
    expect(ended).toEqual(["charged", "charged"]);
  });
});

describe("guards on both actions", () => {
  const restore = "Restore this project before filling in details.";

  it("refuses to quote for an archived project", async () => {
    mocks.readOwnedProject.mockResolvedValue({ id: "p1", archivedAt: new Date() });

    const quote = await quoteAiDetailsAction({ projectId: "p1", sourceIds: ["s1"] });

    expect(quote).toEqual({ message: restore });
    expect(mocks.findMany).not.toHaveBeenCalled();
  });

  it("refuses to fill an archived project: nothing quoted, nothing charged", async () => {
    mocks.readOwnedProject.mockResolvedValue({ id: "p1", archivedAt: new Date() });

    const state = await fillAiDetailsAction({}, fillForm(["s1"], PER_SOURCE));

    expect(state).toEqual({ message: restore });
    expect(mocks.findMany).not.toHaveBeenCalled();
    expect(mocks.runMetered).not.toHaveBeenCalled();
  });

  it("refuses a project that is not the caller's", async () => {
    mocks.readOwnedProject.mockResolvedValue(null);

    expect(await quoteAiDetailsAction({ projectId: "p1", sourceIds: ["s1"] })).toHaveProperty("message");
    expect((await fillAiDetailsAction({}, fillForm(["s1"], PER_SOURCE))).message).toBeTruthy();
    expect(mocks.findMany).not.toHaveBeenCalled();
  });

  it("refuses an object projectId without querying", async () => {
    const quote = await quoteAiDetailsAction({ projectId: { id: "p1" }, sourceIds: ["s1"] } as never);

    expect(quote).toEqual({ message: "Project reference is missing." });
    expect(mocks.readOwnedProject).not.toHaveBeenCalled();
    expect(mocks.findMany).not.toHaveBeenCalled();
  });

  it("refuses a source id that is not a string without querying", async () => {
    const quote = await quoteAiDetailsAction({ projectId: "p1", sourceIds: ["s1", { $ne: "x" }] } as never);

    expect(quote).toEqual({ message: "Project reference is missing." });
    expect(mocks.findMany).not.toHaveBeenCalled();
  });

  it("refuses more ids than a project can hold, in both actions", async () => {
    const ids = Array.from({ length: MAX_SOURCES_PER_PROJECT + 1 }, (_, index) => `s${index}`);

    expect(await quoteAiDetailsAction({ projectId: "p1", sourceIds: ids })).toHaveProperty("message");
    expect((await fillAiDetailsAction({}, fillForm(ids, 999))).message).toBeTruthy();
    expect(mocks.findMany).not.toHaveBeenCalled();
    expect(mocks.runMetered).not.toHaveBeenCalled();
  });

  it("counts a duplicated id once", async () => {
    mocks.findMany.mockResolvedValue([row("s1")]);

    const quote = await quoteAiDetailsAction({ projectId: "p1", sourceIds: ["s1", "s1", "s1"] });

    expect(mocks.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ id: { in: ["s1"] } }) }),
    );
    expect(quote).toEqual({ credits: PER_SOURCE, sourceIds: ["s1"] });

    await fillAiDetailsAction({}, fillForm(["s1", "s1"], PER_SOURCE));
    expect(mocks.runMetered).toHaveBeenCalledTimes(1);
  });

  it("does not let duplicates inflate the cap check", async () => {
    const ids = Array.from({ length: MAX_SOURCES_PER_PROJECT }, () => "s1");

    const quote = await quoteAiDetailsAction({ projectId: "p1", sourceIds: ids });

    expect(quote).toHaveProperty("credits");
  });
});

describe("a database error", () => {
  it("is a message, not a thrown error, when the first read fails", async () => {
    mocks.findMany.mockRejectedValue(new Error("db down"));

    const state = await fillAiDetailsAction({}, fillForm(["s1"], PER_SOURCE));

    expect(state.filled).toBe(0);
    expect(state.message).toContain("try again in a moment");
    expect(mocks.runMetered).not.toHaveBeenCalled();
  });

  it("is a message when reading preferences fails", async () => {
    mocks.readPreferences.mockRejectedValue(new Error("db down"));

    const state = await fillAiDetailsAction({}, fillForm(["s1", "s2"], 2 * PER_SOURCE));

    expect(state.filled).toBe(0);
    expect(state.message).toContain("try again in a moment");
    expect(mocks.runMetered).not.toHaveBeenCalled();
  });
});

describe("wording when nothing is eligible", () => {
  it("is singular for one paper", async () => {
    mocks.findMany.mockResolvedValue([]);

    const state = await fillAiDetailsAction({}, fillForm(["s1"], PER_SOURCE));

    expect(state.message).toBe("This paper already has details, or could not be read.");
    expect(await quoteAiDetailsAction({ projectId: "p1", sourceIds: ["s1"] })).toEqual({
      message: "This paper already has details, or could not be read.",
    });
  });

  it("is plural for several", async () => {
    mocks.findMany.mockResolvedValue([]);

    const state = await fillAiDetailsAction({}, fillForm(["s1", "s2"], PER_SOURCE));

    expect(state.message).toBe("These papers already have details, or could not be read.");
  });
});

// A small in-memory table, so these tests exercise the claim's conditions and
// not canned counts. The claim and release are raw SQL, and they run as
// written in Postgres (PGlite), on a copy of the rows in a table built with the
// real migration; what they changed is copied back.
let pg: PGlite;
let pgQueue: Promise<unknown> = Promise.resolve();
const iso = "'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"'";

beforeAll(async () => {
  pg = new PGlite();
  await pg.exec(`CREATE TABLE "ResearchSource" (
    "id" TEXT PRIMARY KEY, "userId" TEXT NOT NULL, "projectId" TEXT NOT NULL,
    "metadataVerified" BOOLEAN NOT NULL, "year" INTEGER, "updatedAt" TIMESTAMP(3) NOT NULL)`);
  await pg.exec(readFileSync("prisma/migrations/20261221150000_ai_details_claim/migration.sql", "utf8"));
});
type FakeRow = ReturnType<typeof row> & {
  userId: string;
  projectId: string;
  metadataVerified: boolean;
  aiDetailsClaimedAt: Date | null;
  updatedAt: Date;
};

type Where = {
  id?: string | { in: string[] };
  userId?: string;
  projectId?: string;
  metadataVerified?: boolean;
  year?: number | null;
};

function makeTable(ids: string[]) {
  let tick = 1_700_000_000_000;
  const nextTick = () => new Date((tick += 1000));
  const rows: FakeRow[] = ids.map((id) => ({
    ...row(id),
    userId: "user-1",
    projectId: "p1",
    metadataVerified: false,
    aiDetailsClaimedAt: null,
    updatedAt: nextTick(),
  }));

  function matches(r: FakeRow, where: Where): boolean {
    if (where.id !== undefined) {
      const ok = typeof where.id === "string" ? r.id === where.id : where.id.in.includes(r.id);
      if (!ok) return false;
    }
    if (where.userId !== undefined && r.userId !== where.userId) return false;
    if (where.projectId !== undefined && r.projectId !== where.projectId) return false;
    if (where.metadataVerified !== undefined && r.metadataVerified !== where.metadataVerified) return false;
    if (where.year !== undefined && r.year !== where.year) return false;
    return true;
  }

  return {
    rows,
    find: (id: string) => rows.find((r) => r.id === id)!,
    findMany: async ({ where }: { where: Where }) =>
      rows.filter((r) => matches(r, where)).map((r) => ({ ...r })),
    executeRaw: (sql: Prisma.Sql) => {
      const run = pgQueue.then(async () => {
        await pg.exec(`DELETE FROM "ResearchSource"`);
        for (const r of rows) {
          await pg.query(
            `INSERT INTO "ResearchSource" ("id","userId","projectId","metadataVerified","year","updatedAt","aiDetailsClaimedAt")
             VALUES ($1, $2, $3, $4, $5, $6::timestamp(3), $7::timestamp(3))`,
            [r.id, r.userId, r.projectId, r.metadataVerified, r.year, r.updatedAt.toISOString(), r.aiDetailsClaimedAt?.toISOString() ?? null],
          );
        }
        const result = await pg.query(sql.text, sql.values);
        const after = await pg.query<{ id: string; claimed: string | null; updated: string }>(
          `SELECT "id", to_char("aiDetailsClaimedAt", ${iso}) AS "claimed", to_char("updatedAt", ${iso}) AS "updated" FROM "ResearchSource"`,
        );
        for (const { id, claimed, updated } of after.rows) {
          const r = rows.find((candidate) => candidate.id === id)!;
          r.aiDetailsClaimedAt = claimed ? new Date(claimed) : null;
          r.updatedAt = new Date(updated);
        }
        return result.affectedRows ?? 0;
      });
      pgQueue = run.catch(() => undefined);
      return run;
    },
  };
}

function useTable(table: ReturnType<typeof makeTable>) {
  mocks.findMany.mockImplementation(table.findMany);
  mocks.executeRaw.mockImplementation(table.executeRaw);
  // Like the real guarded write: a filled source gets a year and drops out.
  mocks.applyExtractedMetadata.mockImplementation(async (_user: string, id: string) => {
    table.find(id).year = 2019 as never;
    return true;
  });
}

const REVIEW_PROJECT = { title: "Sleep", field: null, researchQuestion: "Does sleep help memory?", subQuestions: [] } as never;

/** A saved AI review (both halves) made at this revision. */
function savedReview(revision: string) {
  const base = { provider: "GEMINI", model: "m", updatedAt: new Date(0), sourceIds: ["s1"], degradedGrounding: false };
  const questions = Array.from({ length: 10 }, (_, i) => ({ group: "methods", sectionId: "x", question: `Q${i}?` }));
  return [
    { ...base, kind: "READINESS_REPORT", content: { revision, findings: [], excerptedSections: 0 } },
    { ...base, kind: "DEFENSE_QUESTIONS", content: { revision, questions } },
  ];
}

const FOUND = {
  title: "T",
  authors: [{ family: "R", given: "A." }],
  year: 2019,
  publication: "J",
  doi: "",
  metadataVerified: false,
};

describe("claiming a source before it is charged", () => {
  it("a claim newer than 10 minutes blocks; an older one does not", async () => {
    const now = new Date();
    const table = makeTable(["s1", "s2"]);
    table.find("s1").aiDetailsClaimedAt = new Date(now.getTime() - 9 * 60 * 1000);
    table.find("s2").aiDetailsClaimedAt = new Date(now.getTime() - 11 * 60 * 1000);
    useTable(table);

    expect(AI_DETAILS_CLAIM_MS).toBe(10 * 60 * 1000);
    expect(await claimAiDetails("user-1", "p1", "s1", now)).toBe(false);
    expect(await claimAiDetails("user-1", "p1", "s2", now)).toBe(true);
    expect(table.find("s2").aiDetailsClaimedAt).toEqual(now);
  });

  it("refuses a claim when the claim column is not what it was when the run listed the paper", async () => {
    const now = new Date();
    const table = makeTable(["s1"]);
    table.find("s1").aiDetailsClaimedAt = new Date(now.getTime() - 20 * 60 * 1000);
    useTable(table);

    // Listed as unclaimed, but another run has claimed and released it since.
    expect(await claimAiDetails("user-1", "p1", "s1", now, null)).toBe(false);
    expect(await claimAiDetails("user-1", "p1", "s1", now, new Date(0))).toBe(false);
    expect(await claimAiDetails("user-1", "p1", "s1", now, table.find("s1").aiDetailsClaimedAt)).toBe(true);
  });

  it("an unlisted-claim argument of null matches a never-claimed paper, and omitting it matches anything free", async () => {
    const now = new Date();
    const table = makeTable(["s1", "s2"]);
    useTable(table);

    expect(await claimAiDetails("user-1", "p1", "s1", now, null)).toBe(true);
    expect(await claimAiDetails("user-1", "p1", "s2", now)).toBe(true);
  });

  it("refuses another user's source, one in another project, a confirmed one and one with a year", async () => {
    const now = new Date();
    const table = makeTable(["theirs", "elsewhere", "confirmed", "dated", "mine"]);
    table.find("theirs").userId = "user-2";
    table.find("elsewhere").projectId = "p2";
    table.find("confirmed").metadataVerified = true;
    table.find("dated").year = 2020 as never;
    useTable(table);

    expect(await claimAiDetails("user-1", "p1", "theirs", now)).toBe(false);
    expect(await claimAiDetails("user-1", "p1", "elsewhere", now)).toBe(false);
    expect(await claimAiDetails("user-1", "p1", "confirmed", now)).toBe(false);
    expect(await claimAiDetails("user-1", "p1", "dated", now)).toBe(false);
    expect(await claimAiDetails("user-1", "p1", "mine", now)).toBe(true);
  });

  it("release only clears its own claim", async () => {
    const older = new Date(Date.now() - 60_000);
    const newer = new Date();
    const table = makeTable(["s1"]);
    table.find("s1").aiDetailsClaimedAt = newer;
    useTable(table);

    await releaseAiDetailsClaim("user-1", "s1", older);
    expect(table.find("s1").aiDetailsClaimedAt).toEqual(newer);
    expect(await claimAiDetails("user-1", "p1", "s1", new Date(), newer)).toBe(false);

    // Releasing writes an already expired time, so a retry in the same
    // millisecond can claim it at once, and a run that listed it earlier cannot.
    await releaseAiDetailsClaim("user-1", "s1", newer);
    expect(table.find("s1").aiDetailsClaimedAt).toEqual(new Date(newer.getTime() - AI_DETAILS_CLAIM_MS - 1));
    expect(await claimAiDetails("user-1", "p1", "s1", newer, null)).toBe(false);
    expect(await claimAiDetails("user-1", "p1", "s1", newer, table.find("s1").aiDetailsClaimedAt)).toBe(true);
  });

  it("release never throws", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.executeRaw.mockRejectedValue(new Error("db down"));

    await expect(releaseAiDetailsClaim("user-1", "s1", new Date())).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("two concurrent fills of the same source meter and extract once", async () => {
    const table = makeTable(["s1"]);
    useTable(table);
    let open: () => void = () => {};
    const gate = new Promise<void>((resolve) => (open = resolve));
    mocks.extractSourceMetadata.mockImplementation(async () => {
      await gate;
      return FOUND;
    });

    const a = fillAiDetailsAction({}, fillForm(["s1"], PER_SOURCE));
    const b = fillAiDetailsAction({}, fillForm(["s1"], PER_SOURCE));
    await new Promise((resolve) => setTimeout(resolve, 20));
    open();
    const [first, second] = await Promise.all([a, b]);

    expect(mocks.runMetered).toHaveBeenCalledTimes(1);
    expect(mocks.extractSourceMetadata).toHaveBeenCalledTimes(1);
    expect((first.filled ?? 0) + (second.filled ?? 0)).toBe(1);
  });

  it("two concurrent fills of several papers charge each once and count only their own", async () => {
    const table = makeTable(["s1", "s2", "s3"]);
    useTable(table);
    mocks.extractSourceMetadata.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return FOUND;
    });

    const [first, second] = await Promise.all([
      fillAiDetailsAction({}, fillForm(["s1", "s2", "s3"], 3 * PER_SOURCE)),
      fillAiDetailsAction({}, fillForm(["s1", "s2", "s3"], 3 * PER_SOURCE)),
    ]);

    expect(mocks.runMetered).toHaveBeenCalledTimes(3);
    expect(mocks.applyExtractedMetadata).toHaveBeenCalledTimes(3);
    expect((first.filled ?? 0) + (second.filled ?? 0)).toBe(3);
    const titles = mocks.extractSourceMetadata.mock.calls.map(([input]) => input.fileNameTitle).sort();
    expect(titles).toEqual(["s1.pdf", "s2.pdf", "s3.pdf"]);
  });

  it("a paper the model found nothing for is charged once even when another run reaches it later", async () => {
    // Nothing found means charged but still eligible, so only the changed
    // claim column keeps the slower run from paying for s2 again.
    const table = makeTable(["s1", "s2"]);
    useTable(table);
    let open: () => void = () => {};
    const gate = new Promise<void>((resolve) => (open = resolve));
    mocks.extractSourceMetadata.mockImplementation(async (input: { fileNameTitle: string }) => {
      if (input.fileNameTitle === "s1.pdf") await gate;
      return null;
    });

    const slow = fillAiDetailsAction({}, fillForm(["s1", "s2"], 2 * PER_SOURCE));
    const fast = fillAiDetailsAction({}, fillForm(["s1", "s2"], 2 * PER_SOURCE));
    await fast;
    open();
    await slow;

    const titles = mocks.extractSourceMetadata.mock.calls.map(([input]) => input.fileNameTitle).sort();
    expect(titles).toEqual(["s1.pdf", "s2.pdf"]);
    expect(mocks.runMetered).toHaveBeenCalledTimes(2);
  });

  it("releases the claim after a failed extraction, so an immediate second fill runs", async () => {
    const table = makeTable(["s1"]);
    useTable(table);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.extractSourceMetadata.mockRejectedValueOnce(new Error("provider blip"));

    await fillAiDetailsAction({}, fillForm(["s1"], PER_SOURCE));

    const again = await fillAiDetailsAction({}, fillForm(["s1"], PER_SOURCE));
    expect(again.filled).toBe(1);
    warn.mockRestore();
  });

  it("a usage limit releases the claim and still stops the loop", async () => {
    const table = makeTable(["s1", "s2"]);
    useTable(table);
    mocks.runMetered.mockRejectedValue(limitError());

    const state = await fillAiDetailsAction({}, fillForm(["s1", "s2"], 2 * PER_SOURCE));

    expect(state.message).toContain("Google's free AI is used up for today.");
    expect(mocks.runMetered).toHaveBeenCalledTimes(1);
    expect(await claimAiDetails("user-1", "p1", "s1", new Date(), table.find("s1").aiDetailsClaimedAt)).toBe(true);
  });

  it("a usage limit still stops the loop when the release itself fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.executeRaw.mockResolvedValueOnce(1).mockRejectedValue(new Error("db down"));
    mocks.runMetered.mockRejectedValue(limitError());

    const state = await fillAiDetailsAction({}, fillForm(["s1", "s2"], 2 * PER_SOURCE));

    expect(state.message).toContain("Google's free AI is used up for today.");
    expect(mocks.runMetered).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("an unrelated write to a waiting paper does not make the run skip it", async () => {
    const table = makeTable(["s1", "s2"]);
    useTable(table);
    mocks.extractSourceMetadata.mockImplementation(async (input: { fileNameTitle: string }) => {
      // Triage, saving a card or attaching a PDF while s1 is running.
      if (input.fileNameTitle === "s1.pdf") table.find("s2").updatedAt = new Date(Date.now() + 5000);
      return FOUND;
    });

    const state = await fillAiDetailsAction({}, fillForm(["s1", "s2"], 2 * PER_SOURCE));

    expect(state.filled).toBe(2);
    expect(mocks.runMetered).toHaveBeenCalledTimes(2);
  });

  it("fills a paper whose claim is 11 minutes old", async () => {
    const table = makeTable(["s1"]);
    table.find("s1").aiDetailsClaimedAt = new Date(Date.now() - 11 * 60 * 1000);
    useTable(table);

    const state = await fillAiDetailsAction({}, fillForm(["s1"], PER_SOURCE));

    expect(state.filled).toBe(1);
  });

  it("a claim write that commits but reports an error is released, and nothing was metered", async () => {
    const table = makeTable(["s1"]);
    useTable(table);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.executeRaw.mockImplementationOnce(async (sql: Prisma.Sql) => {
      await table.executeRaw(sql);
      throw new Error("connection dropped");
    });

    const failed = await fillAiDetailsAction({}, fillForm(["s1"], PER_SOURCE));
    expect(failed.filled).toBe(0);
    expect(mocks.runMetered).not.toHaveBeenCalled();

    const again = await fillAiDetailsAction({}, fillForm(["s1"], PER_SOURCE));
    expect(again.filled).toBe(1);
    warn.mockRestore();
  });

  it("a run that lost the claim does not release the winner's", async () => {
    const table = makeTable(["s1"]);
    useTable(table);
    const held = new Date();
    table.find("s1").aiDetailsClaimedAt = held;

    await fillAiDetailsAction({}, fillForm(["s1"], PER_SOURCE));

    expect(table.find("s1").aiDetailsClaimedAt).toEqual(held);
  });

  it("a fill that finds nothing leaves updatedAt alone, so a saved project review stays current", async () => {
    const table = makeTable(["s1"]);
    useTable(table);
    mocks.extractSourceMetadata.mockResolvedValue(null);
    const before = table.find("s1").updatedAt;
    const review = (artifacts: unknown[] = []) =>
      prepareProjectReview(REVIEW_PROJECT, [], [], [{ ...table.find("s1"), state: "READ" }] as never, artifacts as never);
    const saved = savedReview(review().revision);
    expect(review(saved).saved?.outdated).toBe(false);

    const state = await fillAiDetailsAction({}, fillForm(["s1"], PER_SOURCE));

    expect(state.filled).toBe(0);
    expect(mocks.runMetered).toHaveBeenCalledTimes(1);
    // The claim and its release did run: the column moved on.
    expect(table.find("s1").aiDetailsClaimedAt).not.toBeNull();
    expect(table.find("s1").updatedAt).toEqual(before);
    expect(review(saved).saved?.outdated).toBe(false);
  });

  it("counts the papers it skipped because another run holds them, and charges none of them", async () => {
    const table = makeTable(["s1", "s2", "s3"]);
    table.find("s1").aiDetailsClaimedAt = new Date();
    table.find("s3").aiDetailsClaimedAt = new Date();
    useTable(table);

    const state = await fillAiDetailsAction({}, fillForm(["s1", "s2", "s3"], 3 * PER_SOURCE));

    expect(state).toEqual({ filled: 1, skipped: 2 });
    expect(mocks.runMetered).toHaveBeenCalledTimes(1);
  });

  it("reports skipped papers beside a usage limit", async () => {
    const table = makeTable(["s1", "s2"]);
    table.find("s1").aiDetailsClaimedAt = new Date();
    useTable(table);
    mocks.runMetered.mockRejectedValue(limitError());

    const state = await fillAiDetailsAction({}, fillForm(["s1", "s2"], 2 * PER_SOURCE));

    expect(state).toMatchObject({ filled: 0, skipped: 1 });
    expect(state.message).toContain("Google's free AI is used up for today.");
  });

  it("skips a source another run holds, without metering it", async () => {
    mocks.executeRaw.mockResolvedValue(0);

    const state = await fillAiDetailsAction({}, fillForm(["s1", "s2"], 2 * PER_SOURCE));

    expect(state.filled).toBe(0);
    expect(mocks.runMetered).not.toHaveBeenCalled();
  });
});
