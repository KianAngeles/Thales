import type { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { JobOutOfTimeError } from "@/src/lib/ai/job-deadline";
import { createDatabase } from "./support/database";

// A chat turn whose four minutes are up: free, and the student is told so, in
// every place a message can be sent. With text already on screen it is an
// interrupted reply, charged as one. The real routes, action, chain, meter and
// schema; only sign-in, storage, the AIs' answers and the date are faked.

const mocks = vi.hoisted(() => ({ databaseUrl: "", beforeTurn: () => {} }));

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
vi.mock("@/src/server/auth/session", () => ({ requireOnboardedAppUser: async () => { mocks.beforeTurn(); return user; }, getOptionalOnboardedAppUser: async () => user }));
vi.mock("@/src/server/guards/rate-limit", () => ({ checkRateLimit: async () => { mocks.beforeTurn(); return { ok: true }; }, rateLimits: {}, retryAfterSeconds: () => 1 }));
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
const asked: string[] = [];
/** What each AI does when it is asked. */
function ais(answers: { gemini: (url: string) => Response; groq?: (url: string) => Response }) {
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL) => {
    const url = String(input);
    const ai = url.includes("googleapis") ? "gemini" as const : "groq" as const;
    asked.push(ai);
    const answer = answers[ai];
    if (!answer) throw new Error(`${ai} wasn't expected`);
    return answer(url);
  }));
}
const later = (seconds: number) => vi.setSystemTime(Date.now() + seconds * 1_000);

const USED = { input: 30_000, output: 500 };
/** Paid for and empty, with ten seconds left. */
const emptyTooLate = (url: string) => { later(230); return gemini("", USED)(url); };
/** Text, and then the connection ends with this. */
const cutOff = (ai: "gemini" | "groq", error: Error) => () => {
  const first = ai === "gemini"
    ? { candidates: [{ content: { parts: [{ text: ANSWER }] } }], usageMetadata: { promptTokenCount: USED.input, candidatesTokenCount: USED.output } }
    : { choices: [{ delta: { content: ANSWER } }] };
  let sent = false;
  return new Response(new ReadableStream({
    pull(controller) {
      if (sent) return controller.error(error);
      sent = true;
      controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(first)}\n\n`));
    },
  }, { highWaterMark: 0 }));
};
const down = () => Response.json({ error: { message: "down" } }, { status: 503 });
const DAY = { allowanceCredits: 2_000, spent: 40 };

afterEach(() => { vi.useRealTimers(); });
beforeEach(async () => {
  // Only the date: the database talks over a real socket.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-29T10:00:00Z") });
  asked.length = 0;
  mocks.beforeTurn = () => {};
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
    return { status: 200, events: [{ type: "error", ...await sendStudyPartnerMessageAction({}, form) } as Record<string, unknown>] };
  },
};
type Place = keyof typeof places;


const SENTENCE = "That took too long, so it was stopped. You weren't charged. Try again in a moment.";
const errorIn = (events: Record<string, unknown>[]) => events.find(({ type }) => type === "error")?.message;
const entry = () => prisma.usageEntry.findFirstOrThrow({ where: { id: { not: "writing" } } });
const period = () => prisma.usagePeriod.findFirstOrThrow();

describe.each(Object.keys(places) as Place[])("a message in %s", (place) => {
  it("is free when its time is up before any answer, and says so", async () => {
    ais({ gemini: emptyTooLate });
    const { events } = await places[place]();

    expect(asked).toEqual(["gemini"]);
    expect(errorIn(events)).toBe(SENTENCE);
    expect(await period()).toMatchObject({ spentCredits: DAY.spent, reservedCredits: 0 });
    // Free, but what it used is on record, and so is the request.
    expect(await entry()).toMatchObject({ actualCredits: 0, inputTokens: USED.input, outputTokens: USED.output, geminiCalls: 1 });
    expect(await prisma.chatMessage.count({ where: { role: "ASSISTANT" } })).toBe(0);
  });

  it("asks nobody and holds nothing when the work before it took the time", async () => {
    ais({ gemini: emptyTooLate });
    mocks.beforeTurn = () => later(226);
    const { status, events } = await places[place]();

    // An action has no status of its own.
    expect(status).toBe(place === "the server action" ? 200 : 503);
    expect(events[0]!.message).toBe(SENTENCE);
    expect(asked).toEqual([]);
    expect(await prisma.usageEntry.count()).toBe(1);
    expect(await prisma.chatMessage.count()).toBe(0);
  });
});

/** One reply cut off on screen, by an ordinary broken connection or by the job's time. */
async function cut(place: Place, ai: "gemini" | "groq", error: Error) {
  await prisma.usageEntry.deleteMany({ where: { id: { not: "writing" } } });
  await prisma.chatSession.deleteMany();
  asked.length = 0;
  ais(ai === "gemini" ? { gemini: cutOff(ai, error) } : { gemini: down, groq: cutOff(ai, error) });
  const { events } = await places[place]();
  const { actualCredits, estimatedCredits, inputTokens, outputTokens } = await entry();
  const saved = await prisma.chatMessage.findFirst({ where: { role: "ASSISTANT" } });
  return { events: events.map(({ type }) => type), error: errorIn(events), actualCredits, estimatedCredits, inputTokens, outputTokens, content: saved?.content };
}

describe.each(["gemini", "groq"] as const)("a project reply from %s that was on screen", (ai) => {
  it("is kept and charged like any interrupted one, never above its hold", async () => {
    const broken = await cut("project chat", ai, new Error("terminated"));
    const outOfTime = await cut("project chat", ai, new JobOutOfTimeError({ sent: true }));

    expect(outOfTime).toEqual(broken);
    expect(outOfTime.events).toContain("interrupted");
    expect(outOfTime.error).toBeUndefined();
    expect(outOfTime.content).toContain("Sleep helps recall");
    expect(outOfTime.actualCredits!).toBeLessThanOrEqual(outOfTime.estimatedCredits);
    // Google sends no count before the end, so its broken replies are free today.
    if (ai === "groq") expect(outOfTime.actualCredits).toBeGreaterThan(0);
  });
});

it.each(["Study Partner", "the small window"] as const)("a reply cut off on screen in %s ends as any broken one, and isn't called free", async (place) => {
  const broken = await cut(place, "gemini", new Error("terminated"));
  const outOfTime = await cut(place, "gemini", new JobOutOfTimeError({ sent: true }));

  expect(outOfTime).toEqual(broken);
  expect(asked).toEqual(["gemini"]);
  expect(outOfTime.events).toContain("chunk");
  expect(outOfTime.error).toBe("Study partner reply failed. Try again in a moment.");
});

it("still charges Study Partner's other failures", async () => {
  ais({ gemini: gemini("", USED), groq: down });
  const { events } = await places["Study Partner"]();

  expect(errorIn(events)).not.toBe(SENTENCE);
  expect((await entry()).actualCredits).toBeGreaterThan(0);
});

it("makes no quiz from an offer whose time is up, for free, in one plain sentence", async () => {
  ais({ gemini: emptyTooLate });
  const offered = await post("study-partner", { message: "Quiz me on this", documentId: "doc" });
  const offer = offered.events.find(({ type }) => type === "quiz_offer")!.offer as { messageId: string; credits: number };
  const { events } = await post("study-partner", { acceptQuizOffer: offer.messageId, quotedCredits: offer.credits });

  expect(asked).toEqual(["gemini"]);
  expect(errorIn(events)).toBe(SENTENCE);
  expect(await entry()).toMatchObject({ feature: "QUIZ", actualCredits: 0, inputTokens: USED.input });
  expect(await prisma.quizSet.count()).toBe(0);
  expect(await period()).toMatchObject({ spentCredits: DAY.spent, reservedCredits: 0 });
});
