import { beforeEach, describe, expect, it, vi } from "vitest";

// The priced AI details step. It runs only from these actions, after a shown
// price, and what it charges can never exceed that price.

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  revalidatePath: vi.fn(),
  findMany: vi.fn(),
  updateMany: vi.fn(),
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
  prisma: { researchSource: { findMany: mocks.findMany, updateMany: mocks.updateMany } },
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
import { UsageLimitError } from "@/src/features/usage/server/meter";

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
      geminiRequests: 0,
      geminiRequestAllowance: 20,
    } as never,
    "geminiRequests",
    PER_SOURCE,
  );
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.requireUser.mockResolvedValue({ id: "user-1", timeZone: "Asia/Manila" });
  mocks.readOwnedProject.mockResolvedValue({ id: "p1", archivedAt: null });
  mocks.findMany.mockResolvedValue([row("s1"), row("s2")]);
  mocks.updateMany.mockResolvedValue({ count: 1 });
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
        capChargeAtHold: true,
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

    expect(state).toEqual({ quote: 3 * PER_SOURCE });
    expect(mocks.runMetered).not.toHaveBeenCalled();
    expect(mocks.extractSourceMetadata).not.toHaveBeenCalled();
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
    expect(state.message).toContain("document AI requests");
    expect(mocks.runMetered).toHaveBeenCalledTimes(2);
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/research/p1");
  });

  it("carries on past a source the AI could not read", async () => {
    mocks.extractSourceMetadata.mockRejectedValueOnce(new Error("provider blip"));

    const state = await fillAiDetailsAction({}, fillForm(["s1", "s2"], 2 * PER_SOURCE));

    expect(state.filled).toBe(1);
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

// A small in-memory table that really evaluates the where the claim writes, so
// these tests exercise the conditions and not canned counts. Every matching
// write bumps updatedAt, as Prisma's @updatedAt does.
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
  updatedAt?: Date;
  aiDetailsClaimedAt?: Date | null | { lt: Date };
  OR?: Where[];
  AND?: Where[];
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

  const same = (a: unknown, b: unknown) =>
    a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b;

  function matches(r: FakeRow, where: Where): boolean {
    if (where.id !== undefined) {
      const ok = typeof where.id === "string" ? r.id === where.id : where.id.in.includes(r.id);
      if (!ok) return false;
    }
    if (where.userId !== undefined && r.userId !== where.userId) return false;
    if (where.projectId !== undefined && r.projectId !== where.projectId) return false;
    if (where.metadataVerified !== undefined && r.metadataVerified !== where.metadataVerified) return false;
    if (where.year !== undefined && r.year !== where.year) return false;
    if (where.updatedAt !== undefined && !same(r.updatedAt, where.updatedAt)) return false;
    if (where.aiDetailsClaimedAt !== undefined) {
      const w = where.aiDetailsClaimedAt;
      const ok =
        w === null || w instanceof Date
          ? same(r.aiDetailsClaimedAt, w)
          : r.aiDetailsClaimedAt !== null && r.aiDetailsClaimedAt < w.lt;
      if (!ok) return false;
    }
    if (where.AND && !where.AND.every((clause) => matches(r, clause))) return false;
    if (where.OR && !where.OR.some((clause: Where) => matches(r, clause))) return false;
    return true;
  }

  return {
    rows,
    find: (id: string) => rows.find((r) => r.id === id)!,
    findMany: async ({ where }: { where: Where }) =>
      rows.filter((r) => matches(r, where)).map((r) => ({ ...r })),
    updateMany: async ({ where, data }: { where: Where; data: Partial<FakeRow> }) => {
      const hit = rows.filter((r) => matches(r, where));
      for (const r of hit) Object.assign(r, data, { updatedAt: nextTick() });
      return { count: hit.length };
    },
  };
}

function useTable(table: ReturnType<typeof makeTable>) {
  mocks.findMany.mockImplementation(table.findMany);
  mocks.updateMany.mockImplementation(table.updateMany);
  // Like the real guarded write: a filled source gets a year and drops out.
  mocks.applyExtractedMetadata.mockImplementation(async (_user: string, id: string) => {
    table.find(id).year = 2019 as never;
    return true;
  });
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
    mocks.updateMany.mockRejectedValue(new Error("db down"));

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

    expect(state.message).toContain("document AI requests");
    expect(mocks.runMetered).toHaveBeenCalledTimes(1);
    expect(await claimAiDetails("user-1", "p1", "s1", new Date(), table.find("s1").aiDetailsClaimedAt)).toBe(true);
  });

  it("a usage limit still stops the loop when the release itself fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.updateMany.mockResolvedValueOnce({ count: 1 }).mockRejectedValue(new Error("db down"));
    mocks.runMetered.mockRejectedValue(limitError());

    const state = await fillAiDetailsAction({}, fillForm(["s1", "s2"], 2 * PER_SOURCE));

    expect(state.message).toContain("document AI requests");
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
    mocks.updateMany.mockImplementationOnce(async (args: Parameters<typeof table.updateMany>[0]) => {
      await table.updateMany(args);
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

  it("skips a source another run holds, without metering it", async () => {
    mocks.updateMany.mockResolvedValue({ count: 0 });

    const state = await fillAiDetailsAction({}, fillForm(["s1", "s2"], 2 * PER_SOURCE));

    expect(state.filled).toBe(0);
    expect(mocks.runMetered).not.toHaveBeenCalled();
  });
});
