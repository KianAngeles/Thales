import type { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { DocumentExtractionStatus, UsageFeature, type PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createDatabase } from "./support/database";

// The one count of Google's free day, on the real schema. The real meter,
// chains and provider clients run too; only the network is faked. This database
// runs one statement at a time, so it proves the rules, not the locking.

const mocks = vi.hoisted(() => ({ databaseUrl: "", groq: "fixture" as string | undefined, gemini: "fixture" as string | undefined, after: vi.fn() }));

vi.mock("@/src/lib/config/env", () => ({
  isProduction: false,
  env: {
    get databaseUrl() { return mocks.databaseUrl; },
    get geminiApiKey() { return mocks.gemini; },
    get groqApiKey() { return mocks.groq; },
    geminiDailyRequests: 18, geminiStudentRequests: 5, geminiScannedReserve: 4,
  },
}));
vi.mock("@/src/lib/config/public-env", () => ({ publicEnv: {} }));
vi.mock("next/server", async (original) => ({ ...await original<typeof import("next/server")>(), after: mocks.after }));

let db: PGlite;
let server: PGLiteSocketServer;
let prisma: PrismaClient;
let pool: { end(): Promise<void> } | undefined;
let day: typeof import("@/src/features/usage/server/gemini-day");
let meter: typeof import("@/src/features/usage/server/meter");
let pipeline: typeof import("@/src/lib/ai/pipelines/document-generation");
let period: typeof import("@/src/features/usage/server/period");
let attempts: typeof import("@/src/lib/ai/turn-attempts");

const NOW = new Date("2026-12-27T20:00:00Z");
const TODAY = "2026-12-27";
const students = ["sam", "lee", "ana", "ben", "eve"];

const claim = (userId: string, onlyGemini = false, now = NOW) => day.claimGeminiRequest({ userId, onlyGemini, now });
const total = async (key = TODAY) => (await prisma.geminiDay.findUnique({ where: { day: key } }))?.requests ?? 0;
const share = async (userId: string, key = TODAY) =>
  (await prisma.geminiDayStudent.findUnique({ where: { day_userId: { day: key, userId } } }))?.requests ?? 0;
const set = (requests: number, closedAt: Date | null = null, key = TODAY) =>
  prisma.geminiDay.upsert({ where: { day: key }, create: { day: key, requests, closedAt }, update: { requests, closedAt } });
const setShare = (userId: string, requests: number, key = TODAY) =>
  prisma.geminiDayStudent.upsert({ where: { day_userId: { day: key, userId } }, create: { day: key, userId, requests }, update: { requests } });

beforeAll(async () => {
  db = await createDatabase();
  server = new PGLiteSocketServer({ db, port: 0, host: "127.0.0.1", maxConnections: 20 });
  await server.start();
  mocks.databaseUrl = `postgresql://postgres@${server.getServerConn()}/postgres?sslmode=disable`;
  ({ prisma } = await import("@/src/lib/db/client"));
  pool = (globalThis as { pgPool?: typeof pool }).pgPool;
  day = await import("@/src/features/usage/server/gemini-day");
  meter = await import("@/src/features/usage/server/meter");
  period = await import("@/src/features/usage/server/period");
  pipeline = await import("@/src/lib/ai/pipelines/document-generation");
  attempts = await import("@/src/lib/ai/turn-attempts");
}, 60_000);

afterAll(async () => { await pool?.end(); await server?.stop(); await db?.close(); });

const fetchMock = vi.fn();
const askedHosts = () => fetchMock.mock.calls.map(([url]) => new URL(String(url)).host.split(".").at(-2));
const geminiAnswer = () => Response.json({
  candidates: [{ content: { parts: [{ text: "From Google" }] } }], usageMetadata: { promptTokenCount: 1_000, candidatesTokenCount: 200 },
});
const groqAnswer = () => Response.json({
  choices: [{ message: { content: "From Groq" }, finish_reason: "stop" }], usage: { prompt_tokens: 1_000, completion_tokens: 200 },
});

beforeEach(async () => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  Object.assign(mocks, { groq: "fixture", gemini: "fixture" });
  mocks.after.mockReset();
  fetchMock.mockReset().mockImplementation(async (url: string) => url.includes("googleapis") ? geminiAnswer() : groqAnswer());
  vi.stubGlobal("fetch", fetchMock);
  await db.exec('TRUNCATE "User", "GeminiDay" CASCADE');
  for (const id of students) {
    await prisma.user.create({ data: { id, authUserId: `${id}-auth`, email: `${id}@example.test`, timeZone: "Asia/Manila" } });
  }
});

describe("one claim", () => {
  it("lets 14 ordinary requests through, then only 4 for scanned PDFs, then nobody", async () => {
    for (let index = 0; index < 14; index += 1) expect(await claim(students[index % 3]!)).toEqual({ ok: true, day: TODAY });
    const refused = { ok: false, reason: "day", opensAt: new Date("2026-12-28T08:00:00Z") };

    expect(await claim("ben")).toEqual(refused);
    for (let index = 0; index < 4; index += 1) expect(await claim("ben", true)).toEqual({ ok: true, day: TODAY });
    expect(await claim("eve", true)).toEqual(refused);
    expect(await total()).toBe(18);
    expect(await share("eve")).toBe(0);
  });

  it("refuses a student's 6th, whatever the day has left and whatever it is for", async () => {
    for (let index = 0; index < 5; index += 1) expect((await claim("sam")).ok).toBe(true);

    expect(await claim("sam")).toMatchObject({ ok: false, reason: "student" });
    expect(await claim("sam", true)).toMatchObject({ ok: false, reason: "student" });
    expect([await total(), await share("sam")]).toEqual([5, 5]);
    expect((await claim("lee")).ok).toBe(true);
  });

  it("changes neither count when it is refused", async () => {
    await set(14);
    await setShare("sam", 2);
    expect(await claim("sam")).toMatchObject({ ok: false, reason: "day" });
    expect([await total(), await share("sam")]).toEqual([14, 2]);
    await set(3);
    await setShare("sam", 5);
    expect(await claim("sam")).toMatchObject({ ok: false, reason: "student" });
    expect([await total(), await share("sam")]).toEqual([3, 5]);
  });

  it("never passes a limit with fifty at once", async () => {
    const all = await Promise.all(Array.from({ length: 50 }, (_, index) => claim(students[index % 5]!, index % 2 === 0)));

    expect(all.filter(({ ok }) => ok).length).toBe(await total());
    expect(await total()).toBeLessThanOrEqual(18);
    expect(await total()).toBeGreaterThanOrEqual(14);
    const shares = await Promise.all(students.map((id) => share(id)));
    expect(Math.max(...shares)).toBeLessThanOrEqual(5);
    expect(shares.reduce((sum, count) => sum + count, 0)).toBe(await total());
  });

  it("starts again at midnight in California", async () => {
    await set(18);
    await setShare("sam", 5);
    expect((await claim("sam", false, new Date("2026-12-28T07:59:59Z"))).ok).toBe(false);
    expect(await claim("sam", false, new Date("2026-12-28T08:00:00Z"))).toEqual({ ok: true, day: "2026-12-28" });
  });

  it("fails, counting nothing, for an account that was just deleted", async () => {
    await expect(claim("nobody")).rejects.toThrow();
    expect(await total()).toBe(0);
  });
});

describe("a closed day", () => {
  it("lets nobody claim until the next one", async () => {
    await claim("sam");
    await day.closeGeminiDay(TODAY);

    expect(await claim("lee", true)).toMatchObject({ ok: false, reason: "day" });
    expect(await total()).toBe(1);
    expect((await claim("lee", true, new Date("2026-12-28T08:00:00Z"))).ok).toBe(true);
    expect(await day.readGeminiDay("lee")).toMatchObject({ used: 0, left: 0, leftForScans: 0 });
  });

  it("can be one with no row yet, and stays closed since the first time", async () => {
    await day.closeGeminiDay(TODAY);
    const first = (await prisma.geminiDay.findUniqueOrThrow({ where: { day: TODAY } })).closedAt;
    vi.setSystemTime(new Date(NOW.getTime() + 60_000));
    await day.closeGeminiDay(TODAY);
    expect((await prisma.geminiDay.findUniqueOrThrow({ where: { day: TODAY } })).closedAt).toEqual(first);
  });
});

describe("reading the day", () => {
  it("counts what is left for everyone without the requests kept for scanned PDFs", async () => {
    expect(await day.readGeminiDay("sam")).toEqual({ used: 0, share: 5, left: 14, leftForScans: 18, opensAt: new Date("2026-12-28T08:00:00Z") });
    await set(9);
    await setShare("sam", 3);
    expect(await day.readGeminiDay("sam")).toMatchObject({ used: 3, share: 5, left: 5, leftForScans: 9 });
    await set(16);
    expect(await day.readGeminiDay("sam")).toMatchObject({ left: 0, leftForScans: 2 });
  });

  it("tells whether an ordinary request would be refused", async () => {
    expect(await day.isGeminiUsedUp("sam")).toBe(false);
    await set(14);
    expect(await day.isGeminiUsedUp("sam")).toBe(true);
    await set(3);
    await setShare("sam", 5);
    expect(await day.isGeminiUsedUp("sam")).toBe(true);
    expect(await day.isGeminiUsedUp("lee")).toBe(false);
  });

  it("leaves a day opened at 1,000 credits alone, and opens the next one at 2,000", async () => {
    await db.exec(`INSERT INTO "UsagePeriod" ("id", "userId", "dayKey", "periodEnd", "allowanceCredits", "updatedAt")
      VALUES ('old', 'ana', '2020-01-01', '2099-01-01', 1000, now())`);
    const open = async () => (await period.openPeriod({ userId: "ana", timeZone: "UTC" })).allowanceCredits;
    expect(await open()).toBe(1_000);

    await db.exec(`UPDATE "UsagePeriod" SET "periodEnd" = '2020-01-02' WHERE "id" = 'old'`);
    expect(await open()).toBe(2_000);
    const { rows } = await db.query(`SELECT "allowanceCredits" FROM "UsagePeriod" WHERE "userId" = 'ana' ORDER BY "dayKey"`);
    expect(rows).toEqual([{ allowanceCredits: 1_000 }, { allowanceCredits: 2_000 }]);
  });

  it("goes with the usage reading, and is left out without Google's AI or when it can't be read", async () => {
    await setShare("sam", 3);
    await set(5);
    const read = () => period.readUsageSnapshot({ userId: "sam", timeZone: "UTC" });
    expect((await read()).googleAi).toEqual({ used: 3, share: 5, left: 9, leftForScans: 13, opensAt: "2026-12-28T08:00:00.000Z" });

    mocks.gemini = undefined;
    expect((await read()).googleAi).toBeNull();
    mocks.gemini = "fixture";
    await db.exec('ALTER TABLE "GeminiDay" RENAME TO "Gone"');
    try {
      expect(await read()).toMatchObject({ googleAi: null, remainingCredits: 2_000 });
      expect(console.error).toHaveBeenCalled();
    } finally {
      await db.exec('ALTER TABLE "Gone" RENAME TO "GeminiDay"');
    }
  });
});

describe("clean-up", () => {
  it("drops days over 30 days old after a claim, now and then, and never fails it", async () => {
    vi.setSystemTime(new Date(NOW.getTime() + 24 * 3_600_000));
    const later = new Date(Date.now());
    for (const key of ["2026-11-27", "2026-11-28"]) {
      await set(3, null, key);
      await setShare("sam", 3, key);
    }
    await claim("sam", false, later);
    await claim("sam", false, later);
    expect(mocks.after).toHaveBeenCalledOnce();
    await mocks.after.mock.calls[0]![0]();

    expect((await prisma.geminiDay.findMany({ orderBy: { day: "asc" } })).map((row) => row.day)).toEqual(["2026-11-28", "2026-12-28"]);
    expect((await prisma.geminiDayStudent.findMany({ orderBy: { day: "asc" } })).map((row) => row.day)).toEqual(["2026-11-28", "2026-12-28"]);

    vi.setSystemTime(new Date(NOW.getTime() + 72 * 3_600_000));
    mocks.after.mockImplementation(() => { throw new Error("no request"); });
    expect((await claim("sam", false, new Date())).ok).toBe(true);
  });

  it("takes a deleted student's rows and leaves the day's total", async () => {
    await claim("sam");
    await claim("lee");
    await prisma.user.delete({ where: { id: "sam" } });
    expect(await prisma.geminiDayStudent.findMany()).toEqual([{ day: TODAY, userId: "lee", requests: 1 }]);
    expect(await total()).toBe(2);
  });
});

describe("a turn", () => {
  const text = { title: "Paper", notes: "Sleep fell.", hasPdfSource: false, extractionStatus: DocumentExtractionStatus.READY, extractedText: "" };
  const scan = {
    ...text, title: "Scan", notes: "", hasPdfSource: true, extractionStatus: DocumentExtractionStatus.INSUFFICIENT,
    file: { mimeType: "application/pdf", dataBase64: "JVBERi0=" },
  };
  const SHARE_USED = "You've used your 5 Google AI requests for today. Only Google's AI can read this scanned PDF. Try again after 4:00 PM.";
  const DAY_USED = "Google's free AI is used up for today. Only it can read this scanned PDF. Try again after 4:00 PM.";

  const turn = <T,>(work: () => Promise<T>, credits = 50) => meter.runMetered({
    userId: "sam", timeZone: "Asia/Manila", startedAt: Date.now(), feature: UsageFeature.SUMMARY, waiveOnFailure: true,
    estimate: { credits, inputTokens: 1, outputTokens: 1, complexityScore: 0 },
  }, work);
  const spent = async () => (await prisma.usagePeriod.findFirstOrThrow({ where: { userId: "sam" } }));

  it("counts a request that failed, and writes it for history too", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes("googleapis")) throw new DOMException("The operation timed out.", "TimeoutError");
      return groqAnswer();
    });
    expect((await turn(() => pipeline.generateSummaryWithFallback(text))).value.provider).toBe("GROQ");
    expect([await total(), await share("sam")]).toEqual([1, 1]);

    fetchMock.mockImplementation(async () => geminiAnswer());
    expect((await turn(() => pipeline.generateSummaryWithFallback(text))).value.provider).toBe("GEMINI");
    expect([await total(), await share("sam")]).toEqual([2, 2]);
    expect(await spent()).toMatchObject({ geminiRequests: 1 });
  });

  it("never decides by the old count on the period", async () => {
    await turn(async () => {});
    await prisma.usagePeriod.updateMany({ data: { geminiRequests: 18, geminiRequestAllowance: 18 } });
    expect((await turn(() => pipeline.generateSummaryWithFallback(text))).value.provider).toBe("GEMINI");
  });

  it("goes to the next AI when somebody else takes the last request after it began", async () => {
    const { value } = await turn(async () => {
      await set(14);
      return pipeline.generateSummaryWithFallback(text);
    });
    expect(value.provider).toBe("GROQ");
    expect(askedHosts()).toEqual(["groq"]);
    expect(await total()).toBe(14);
  });

  it("charges no more than the price shown when Groq answers a turn priced for Google's AI", async () => {
    const estimates = await import("@/src/features/usage/domain/estimates");
    await setShare("sam", 5);
    await set(5);
    // Priced for Google's AI though none is left: the highest price.
    expect(estimates.chatMessageProvider()).toBe("GEMINI");
    await turn(() => pipeline.generateSummaryWithFallback(text));
    // (1000 + 4 × 200) / 100 = 18 at Google's weight, 11 at Groq's.
    expect((await spent()).spentCredits).toBe(11);
    expect(askedHosts()).toEqual(["groq"]);
  });

  it("uses the kept requests for a scanned PDF, notes or not, and for nothing else", async () => {
    await set(14);
    expect((await turn(() => pipeline.generateSummaryWithFallback(scan))).value.provider).toBe("GEMINI");
    expect((await turn(() => pipeline.generateSummaryWithFallback({ ...scan, notes: "My notes." }))).value.provider).toBe("GEMINI");
    expect((await turn(() => pipeline.generateSummaryWithFallback(text))).value.provider).toBe("GROQ");
    expect(await total()).toBe(16);
  });

  it("answers a scanned PDF from its notes when the whole day is gone", async () => {
    await set(18);
    expect((await turn(() => pipeline.generateSummaryWithFallback({ ...scan, notes: "My notes." }))).value.provider).toBe("GROQ");
  });

  it.each([
    ["the share", () => setShare("sam", 5), SHARE_USED],
    ["the day", () => set(18), DAY_USED],
    ["a closed day", () => set(2, NOW), DAY_USED],
  ])("says when to come back for a scanned PDF, before any hold, when %s is used up", async (_what, use, message) => {
    await use();
    await expect(meter.beginMeteredTurn({
      userId: "sam", timeZone: "Asia/Manila", startedAt: Date.now(), feature: UsageFeature.QUIZ, needsGemini: attempts.needsGemini(scan),
      estimate: { credits: 5, inputTokens: 1, outputTokens: 1, complexityScore: 0 },
    })).rejects.toThrow(message);
    expect(await prisma.usageEntry.count()).toBe(0);
    await expect(turn(() => pipeline.generateSummaryWithFallback(scan))).rejects.toThrow(message);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["the share", () => setShare("sam", 5), SHARE_USED],
    ["the day", () => set(18), DAY_USED],
  ])("says the same when %s goes after the turn began, and charges nothing", async (_what, use, message) => {
    const refused = await turn(async () => {
      await use();
      return pipeline.generateSummaryWithFallback(scan);
    }).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(meter.UsageLimitError);
    expect((refused as Error).message).toBe(message);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await spent()).toMatchObject({ spentCredits: 0, reservedCredits: 0 });
  });

  it("doesn't mention a scanned PDF when Google's is the only AI and the work was text", async () => {
    mocks.groq = undefined;
    vi.resetModules();
    const fresh = {
      meter: await import("@/src/features/usage/server/meter"),
      pipeline: await import("@/src/lib/ai/pipelines/document-generation"),
      needsGemini: (await import("@/src/lib/ai/turn-attempts")).needsGemini,
    };
    const input = {
      userId: "sam", timeZone: "Asia/Manila", startedAt: Date.now(), feature: UsageFeature.SUMMARY,
      estimate: { credits: 5, inputTokens: 1, outputTokens: 1, complexityScore: 0 },
    };
    await set(14);
    const message = "Google's free AI is used up for today. Try again after 4:00 PM.";
    await expect(fresh.meter.beginMeteredTurn({ ...input, needsGemini: fresh.needsGemini() })).rejects.toThrow(message);
    await expect(fresh.meter.runMetered(input, () => fresh.pipeline.generateSummaryWithFallback(text))).rejects.toThrow(message);
    // The kept ones are still there for a scan.
    expect((await fresh.meter.runMetered({ ...input, needsGemini: fresh.needsGemini(scan) }, () =>
      fresh.pipeline.generateSummaryWithFallback(scan))).value.provider).toBe("GEMINI");
  });

  it("asks the next AI, sending Google nothing, when the count can't be written", async () => {
    const { value } = await turn(async () => {
      await db.exec('ALTER TABLE "GeminiDayStudent" RENAME TO "Gone"');
      try {
        return await pipeline.generateSummaryWithFallback(text);
      } finally {
        await db.exec('ALTER TABLE "Gone" RENAME TO "GeminiDayStudent"');
      }
    });
    expect(value.provider).toBe("GROQ");
    expect(askedHosts()).toEqual(["groq"]);
    expect(console.error).toHaveBeenCalled();
  });

  it("closes the day for everyone when Google says so, and Groq answers", async () => {
    vi.setSystemTime(new Date("2026-12-28T07:59:50Z"));
    fetchMock.mockImplementation(async (url: string) => {
      if (!url.includes("googleapis")) return groqAnswer();
      // Midnight in California passes while Google is answering.
      vi.setSystemTime(new Date("2026-12-28T08:00:01Z"));
      return Response.json({ error: { message: "quota", details: [{ quotaId: "GenerateRequestsPerDay" }] } }, { status: 429 });
    });
    expect((await turn(() => pipeline.generateSummaryWithFallback(text))).value.provider).toBe("GROQ");
    expect(await prisma.geminiDay.findMany()).toEqual([{ day: TODAY, requests: 1, closedAt: expect.any(Date) }]);
  });
});
