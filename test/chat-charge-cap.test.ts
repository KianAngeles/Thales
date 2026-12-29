import type { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { creditsFor } from "@/src/features/usage/domain/credits";
import { createDatabase } from "./support/database";

// An ordinary chat message never costs more than the price it held. The real
// routes, action, chain, meter and schema; only sign-in, storage and the AIs'
// answers are faked.

const mocks = vi.hoisted(() => ({ databaseUrl: "" }));

vi.mock("@/src/lib/config/env", () => ({
  isProduction: false,
  env: {
    get databaseUrl() { return mocks.databaseUrl; },
    geminiApiKey: "fixture", groqApiKey: "fixture", rateLimitHmacKey: "x".repeat(32),
    geminiDailyRequests: 450, geminiStudentRequests: 60, geminiScannedReserve: 30,
  },
}));
vi.mock("@/src/lib/config/public-env", () => ({ publicEnv: {} }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`redirect ${url}`); }, notFound: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
const user = { id: "sam", timeZone: "UTC", displayName: "Sam" };
vi.mock("@/src/server/auth/session", () => ({ requireOnboardedAppUser: async () => user, getOptionalOnboardedAppUser: async () => user }));
vi.mock("@/src/server/guards/rate-limit", () => ({ checkRateLimit: async () => ({ ok: true }), rateLimits: {}, retryAfterSeconds: () => 1 }));
vi.mock("@/src/lib/supabase/server", () => ({ createServerSupabaseClient: async () => ({}) }));
vi.mock("@/src/server/guards/require-api-user", () => ({
  requireApiUser: async () => ({ ok: true, appUser: user, finalizeResponse: (response: Response) => response, supabase: {} }),
}));

let db: PGlite;
let server: PGLiteSocketServer;
let prisma: PrismaClient;
let pool: { end(): Promise<void> } | undefined;

beforeAll(async () => {
  db = await createDatabase();
  server = new PGLiteSocketServer({ db, port: 0, host: "127.0.0.1", maxConnections: 20 });
  await server.start();
  mocks.databaseUrl = `postgresql://postgres@${server.getServerConn()}/postgres?sslmode=disable`;
  ({ prisma } = await import("@/src/lib/db/client"));
  pool = (globalThis as { pgPool?: typeof pool }).pgPool;
  await import("@/app/api/study-partner/messages/route");
  await import("@/app/api/research/messages/route");
  await import("@/src/features/study-partner/actions/study-partner");
}, 60_000);
afterAll(async () => { vi.unstubAllGlobals(); await pool?.end(); await server?.stop(); await db?.close(); });

const ANSWER = "Sleep helps recall [S1.1].";
type Tokens = { input: number; output: number };
const sse = (...events: object[]) => new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""));
const gemini = (text: string, { input, output }: Tokens, finishReason = "STOP") => (url: string) => {
  const answer = { candidates: [{ finishReason, content: { parts: [{ text }] } }], usageMetadata: { promptTokenCount: input, candidatesTokenCount: output } };
  return url.includes("stream") ? sse(answer) : Response.json(answer);
};
const groq = (text: string, { input, output }: Tokens) => (_: string, body: { stream?: boolean }) => {
  const usage = { prompt_tokens: input, completion_tokens: output };
  return body.stream
    ? sse({ choices: [{ delta: { content: text }, finish_reason: "stop" }] }, { choices: [], usage })
    : Response.json({ choices: [{ message: { content: text }, finish_reason: "stop" }], usage });
};
const asked: string[] = [];
function ais(answers: { gemini: ReturnType<typeof gemini>; groq?: ReturnType<typeof groq> }) {
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init: RequestInit) => {
    const url = String(input);
    const ai = url.includes("googleapis") ? "gemini" as const : "groq" as const;
    asked.push(ai);
    const answer = answers[ai];
    if (!answer) throw new Error(`${ai} wasn't expected`);
    return answer(url, JSON.parse(String(init.body)));
  }));
}

const MANY = { input: 900_000, output: 60_000 };
const FEW = { input: 300, output: 20 };
const DAY = { allowanceCredits: 2_000, spent: 40 };

beforeEach(async () => {
  asked.length = 0;
  for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockReset().mockImplementation(() => {});
  await db.exec('TRUNCATE "User" CASCADE');
  await prisma.user.create({ data: { id: "sam", authUserId: "sam-auth", email: "sam@example.test", onboardingCompleted: true } });
  await prisma.document.create({ data: { id: "doc", userId: "sam", title: "Sleep", content: "Sleep helps recall. ".repeat(100) } });
  await prisma.researchProject.create({ data: { id: "p1", userId: "sam", title: "Sleep project", paperType: "THESIS", level: "UNDERGRADUATE", template: "IMRAD", citationStyle: "APA7" } });
  await prisma.researchSource.create({ data: {
    id: "s1", documentId: "doc", userId: "sam", projectId: "p1", title: "Sleep at school", authors: [{ family: "Cruz", given: "A" }], year: 2020,
    access: "FULL_TEXT", state: "READ", position: 0,
    sourceCard: {
      objective: "Whether sleep matters.", method: { design: "", sample: "", instrument: "", setting: "", yearOfData: "" },
      findings: [{ id: "f1", claim: "Sleep helps recall.", pageRef: "" }], limitations: [], relevanceToQuestion: "",
    },
  } });
  // Some section writing earlier today, which a capped chat must not eat into.
  const { openPeriod } = await import("@/src/features/usage/server/period");
  const { id } = await openPeriod({ userId: "sam", timeZone: "UTC" });
  await prisma.usagePeriod.update({ where: { id }, data: { spentCredits: DAY.spent, allowanceCredits: DAY.allowanceCredits } });
  await prisma.usageEntry.create({ data: {
    id: "writing", userId: "sam", periodId: id, feature: "RESEARCH_WRITING", status: "SETTLED", estimatedCredits: 40, actualCredits: 40, expiresAt: new Date(), settledAt: new Date(),
  } });
});

async function post(route: "study-partner" | "research", body: object) {
  const { POST } = route === "research" ? await import("@/app/api/research/messages/route") : await import("@/app/api/study-partner/messages/route");
  const response = await POST(new NextRequest(`http://localhost/api/${route}/messages`, {
    method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" },
  }));
  return { status: response.status, events: (await response.text()).trim().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>) };
}
const question = "What does sleep do?";
const places = {
  "Study Partner": () => post("study-partner", { message: question, documentId: "doc" }),
  "the small window": () => post("study-partner", { message: question, documentId: "doc", surface: "WIDGET" }),
  "project chat": () => post("research", { projectId: "p1", message: question }),
  "the server action": async () => {
    const { sendStudyPartnerMessageAction } = await import("@/src/features/study-partner/actions/study-partner");
    const form = new FormData();
    form.set("message", question);
    form.set("documentId", "doc");
    await expect(sendStudyPartnerMessageAction({}, form)).rejects.toThrow("redirect ");
    return { status: 200, events: [] };
  },
};
type Place = keyof typeof places;
const everyPlace = Object.keys(places) as Place[];

/** What was charged, after checking that every number a student can see says the same. */
async function charged() {
  const { readUsageSnapshot, readWeeklyUsage } = await import("@/src/features/usage/server/period");
  const entry = await prisma.usageEntry.findFirstOrThrow({ where: { id: { not: "writing" } } });
  const period = await prisma.usagePeriod.findFirstOrThrow();
  const credits = period.spentCredits - DAY.spent;
  const snapshot = await readUsageSnapshot({ userId: "sam", timeZone: "UTC" });
  const weekly = await prisma.usageEntry.groupBy({ by: ["feature"], _sum: { actualCredits: true } });
  const shown = [{ feature: "CHAT", credits }, { feature: "RESEARCH_WRITING", credits: 40 }];

  expect(period.reservedCredits).toBe(0);
  expect(entry).toMatchObject({ status: "SETTLED", feature: "CHAT", actualCredits: credits });
  expect(snapshot).toMatchObject({ usedCredits: period.spentCredits, remainingCredits: period.allowanceCredits - period.spentCredits });
  expect(snapshot.breakdown).toHaveLength(2);
  expect(snapshot.breakdown).toEqual(expect.arrayContaining(shown));
  expect(weekly).toHaveLength(2);
  const today = (await readWeeklyUsage("sam", "UTC")).rows.at(-1)!;
  expect(today.total).toBe(period.spentCredits);
  return { credits, held: entry.estimatedCredits, entry, period };
}
const capLines = () => vi.mocked(console.info).mock.calls.filter(([line]) => line === "[usage] quote cap applied");

describe.each(everyPlace)("a message in %s", (place) => {
  it("is charged exactly its hold when the AI reports far more, everywhere it is shown", async () => {
    ais({ gemini: gemini(ANSWER, MANY) });
    const { events } = await places[place]();
    const { credits, held, entry } = await charged();

    expect(held).toBeGreaterThan(0);
    expect(credits).toBe(held);
    if (events.length > 0) expect(events.at(-1)).toMatchObject({ type: "usage", usage: { usedCredits: DAY.spent + held } });
    // What was really used stays on record: the tokens here, the credits in the log.
    expect(entry).toMatchObject({ inputTokens: MANY.input, outputTokens: MANY.output });
    expect(capLines()).toEqual([["[usage] quote cap applied", {
      entryId: entry.id, chargedCredits: held, actualCredits: creditsFor({ provider: "GEMINI", inputTokens: MANY.input, outputTokens: MANY.output }),
    }]]);
  });

  it("is charged what it used when that is less", async () => {
    ais({ gemini: gemini(ANSWER, FEW) });
    await places[place]();
    const { credits, held } = await charged();

    expect(credits).toBe(creditsFor({ provider: "GEMINI", inputTokens: FEW.input, outputTokens: FEW.output }));
    expect(credits).toBeGreaterThan(0);
    expect(credits).toBeLessThan(held);
    expect(capLines()).toEqual([]);
  });

  it("is capped as a whole when a second AI had to answer", async () => {
    // Paid for, and empty.
    ais({ gemini: gemini("", MANY), groq: groq(ANSWER, MANY) });
    await places[place]();
    const { credits, held, entry } = await charged();

    // Outside project chat, Groq's draft gets a second pass.
    expect(asked).toEqual(place === "project chat" ? ["gemini", "groq"] : ["gemini", "groq", "groq"]);
    expect(entry).toMatchObject({ provider: "GROQ", geminiCalls: 1 });
    expect(entry.inputTokens).toBe(asked.length * MANY.input);
    expect(credits).toBe(held);
  });

  it("never passes the day's allowance, and is refused for free when its hold doesn't fit", async () => {
    ais({ gemini: gemini(ANSWER, FEW) });
    await places[place]();
    const { held } = await charged();
    await db.exec(`DELETE FROM "ChatSession"; DELETE FROM "UsageEntry" WHERE "id" <> 'writing'`);

    // Exactly enough for the hold.
    await prisma.usagePeriod.updateMany({ data: { spentCredits: DAY.spent, allowanceCredits: DAY.spent + held } });
    ais({ gemini: gemini(ANSWER, MANY) });
    await places[place]();
    const { period } = await charged();
    expect(period.spentCredits).toBe(period.allowanceCredits);

    asked.length = 0;
    if (place === "the server action") await expect(places[place]()).rejects.toThrow();
    else expect((await places[place]()).status).toBe(429);
    expect(asked).toEqual([]);
    expect(await prisma.usagePeriod.findFirstOrThrow()).toMatchObject({ spentCredits: period.spentCredits, reservedCredits: 0 });
  });
});

it("caps an interrupted project reply that is kept", async () => {
  ais({ gemini: gemini(`${ANSWER} And then`, MANY, "MAX_TOKENS") });
  const { events } = await places["project chat"]();
  const { credits, held } = await charged();

  expect(events.map(({ type }) => type)).toContain("interrupted");
  expect(credits).toBe(held);
});
