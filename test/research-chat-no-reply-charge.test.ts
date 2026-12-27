import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { DocumentExtractionStatus } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// A project chat turn that keeps no reply costs the student nothing. The real
// route, chain, provider clients, meter and usage SQL run here, the SQL in
// PGlite; what is faked is the network and the chat tables.

const mocks = vi.hoisted(() => ({
  createSession: vi.fn(), createMessage: vi.fn(), findSession: vi.fn(), query: vi.fn(), preferred: { value: "GROQ" },
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/src/lib/config/env", () => ({
  env: { geminiApiKey: "fixture", groqApiKey: "fixture", openrouterApiKey: "fixture", openrouterChatModel: "openrouter/test" }, isProduction: false,
}));
vi.mock("@/src/lib/config/public-env", () => ({ publicEnv: {} }));
vi.mock("@/src/lib/db/client", () => ({
  prisma: {
    $queryRaw: ({ text, values }: { text: string; values: unknown[] }) => mocks.query(text, values),
    usagePeriod: { findFirst: async () => (await mocks.query(`SELECT * FROM "UsagePeriod"`))[0] },
    usageEntry: { findMany: async () => [] },
    chatSession: { create: mocks.createSession, findFirst: mocks.findSession },
    chatMessage: { create: mocks.createMessage },
    researchSection: { findMany: async () => [] },
  },
}));
vi.mock("@/src/features/usage/server/gemini-day", async () => (await import("./support/open-gemini")).openGeminiDay);
vi.mock("@/src/server/guards/require-api-user", () => ({
  requireApiUser: async () => ({ ok: true, appUser: { id: "owner", timeZone: "UTC" }, finalizeResponse: (response: Response) => response }),
}));
vi.mock("@/src/server/guards/rate-limit", () => ({
  checkRateLimit: async () => ({ ok: true }), rateLimits: { chat: {} }, retryAfterSeconds: vi.fn(),
}));
vi.mock("@/src/features/research/server/projects", () => ({ readOwnedProject: async () => ({ id: "project", title: "Project" }) }));
vi.mock("@/src/features/research/server/research-chat", () => ({
  buildResearchChatContext: async () => ({
    availableCount: 1, selection: { ids: ["source-1"], mode: "all", reason: "small-project" }, notSent: [],
    document: {
      title: "Paper", notes: "=== [S1] ===\n[S1.1] Sleep fell.", hasPdfSource: false,
      extractionStatus: DocumentExtractionStatus.READY, extractedText: "",
    },
    sourceCount: 1, sourceIds: ["source-1"], findingIdsBySource: { "source-1": ["f1"] },
  }),
}));
vi.mock("@/src/features/settings/server/read", () => ({ readPreferences: async () => ({ preferredProvider: mocks.preferred.value }) }));

import { POST } from "@/app/api/research/messages/route";

let db: PGlite;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE TYPE "AiProvider" AS ENUM ('GEMINI', 'GROQ', 'OPENROUTER');
    CREATE TABLE "User" ("id" TEXT PRIMARY KEY);
    INSERT INTO "User" VALUES ('owner');
  `);
  await db.exec(readFileSync("prisma/migrations/20260823161349_add_usage_metering/migration.sql", "utf8"));
}, 60_000);
afterAll(async () => { await db?.close(); });

// What the day looked like before the turn: 40 credits of writing, 3 Gemini requests.
beforeEach(async () => {
  vi.resetAllMocks();
  for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  await db.exec(`
    DELETE FROM "UsagePeriod";
    INSERT INTO "UsagePeriod" ("id","dayKey","periodEnd","allowanceCredits","geminiRequestAllowance","spentCredits","geminiRequests","userId","updatedAt")
      VALUES ('period','2099-01-01','2099-01-02',1000,18,40,3,'owner',now());
    INSERT INTO "UsageEntry" ("id","feature","status","estimatedCredits","actualCredits","expiresAt","periodId","userId")
      VALUES ('earlier','SUMMARY','SETTLED',40,40,now(),'period','owner');
  `);
  mocks.query.mockImplementation(async (text: string, values: unknown[] = []) => (await db.query(text, values)).rows);
  mocks.createSession.mockResolvedValue({ id: "chat", title: "t", updatedAt: new Date() });
  mocks.createMessage.mockResolvedValue({ id: "reply" });
  mocks.findSession.mockResolvedValue({ id: "chat" });
  vi.stubGlobal("fetch", vi.fn());
});

type Provider = "GEMINI" | "GROQ" | "OPENROUTER";
type Ending = "complete" | "output limit" | "provider error" | "connection lost";
const encode = (event: object) => new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`);

/** A provider's stream of `text`, in its own shape, ending as told. `gate` holds back the ending. */
function answers(provider: Provider, text: string, ending: Ending, gate: Promise<void> = Promise.resolve()) {
  mocks.preferred.value = provider;
  const gemini = provider === "GEMINI";
  const said = gemini
    ? { candidates: [{ content: { parts: [{ text }] } }] }
    : { choices: [{ delta: { content: text }, finish_reason: null }] };
  const finish = gemini
    ? { candidates: [{ finishReason: ending === "complete" ? "STOP" : "MAX_TOKENS" }], usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 200 } }
    : { choices: [{ delta: {}, finish_reason: ending === "complete" ? "stop" : "length" }], usage: { prompt_tokens: 1000, completion_tokens: 200 } };
  vi.mocked(fetch).mockImplementation(async () => {
    let started = false;
    return new Response(new ReadableStream({
      // The ending waits for the text to be read: an error drops what is queued.
      async pull(controller) {
        if (!started) {
          started = true;
          return controller.enqueue(encode(said));
        }
        await gate;
        if (ending === "connection lost") return controller.error(new Error("connection reset"));
        controller.enqueue(encode(ending === "provider error" ? { error: { message: "overloaded" } } : finish));
        controller.close();
      },
    }, { highWaterMark: 0 }));
  });
}

const ask = () => POST(new NextRequest("http://localhost/api/research/messages", {
  method: "POST", body: JSON.stringify({ projectId: "project", sessionId: null, message: "What happens to sleep?" }),
}));
const eventsOf = async (response: Response) =>
  (await response.text()).trim().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);
const period = async () => (await db.query<Record<string, unknown>>(`SELECT * FROM "UsagePeriod"`)).rows[0];
const entry = async () => (await db.query<Record<string, unknown>>(`SELECT * FROM "UsageEntry" WHERE "id" <> 'earlier'`)).rows[0];

// (1000 + 4×200) / 100 = 18, by each provider's weight.
const providers = [["GEMINI", 18, 1], ["GROQ", 11, 0], ["OPENROUTER", 7, 0]] as const;

/** Nothing spent or held, and a usage event that reads the same as before the turn. */
async function expectFree(events: Record<string, unknown>[], geminiCalls: number) {
  expect(await period()).toMatchObject({ spentCredits: 40, reservedCredits: 0, geminiRequests: 3 + geminiCalls });
  expect(await entry()).toMatchObject({ status: "SETTLED", actualCredits: 0, geminiCalls });
  expect(events.at(-1)).toMatchObject({
    type: "usage",
    usage: { usedCredits: 40, remainingCredits: 960, breakdown: [{ feature: "SUMMARY", credits: 40 }] },
  });
}

describe("a Gemini request that gives no text", () => {
  const groqAnswers = () => new Response([
    { choices: [{ delta: { content: "Sleep fell [S1.1]." }, finish_reason: "stop" }] },
    { choices: [], usage: { prompt_tokens: 1000, completion_tokens: 200 } },
  ].map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""));
  const isGemini = (url: unknown) => String(url).includes("googleapis");

  it.each([
    ["times out before it answers", async () => { throw new DOMException("The operation timed out.", "TimeoutError"); }, 1],
    ["breaks off before any text", async () => new Response(`data: ${JSON.stringify({ error: { message: "overloaded" } })}\n\n`), 1],
    ["is refused", async () => Response.json({ error: { message: "busy" } }, { status: 503 }), 0],
  ])("counts only if it was really made, and Groq's reply is charged: one that %s", async (_, gemini, counted) => {
    mocks.preferred.value = "GEMINI";
    vi.mocked(fetch).mockImplementation(async (url) => isGemini(url) ? gemini() : groqAnswers());
    const events = await eventsOf(await ask());

    expect(events.map((event) => event.type)).toContain("saved");
    expect(await period()).toMatchObject({ spentCredits: 51, reservedCredits: 0, geminiRequests: 3 + counted });
  });

  it("counts a timed-out request, at 0 credits, when nobody else can answer", async () => {
    mocks.preferred.value = "GEMINI";
    vi.mocked(fetch).mockImplementation(async (url) => {
      if (isGemini(url)) throw new DOMException("The operation timed out.", "TimeoutError");
      return Response.json({ error: { message: "busy" } }, { status: 429 });
    });
    await expectFree(await eventsOf(await ask()), 1);
  });
});

it("shows and saves a project chat reply with the model Google says answered", async () => {
  mocks.preferred.value = "GEMINI";
  vi.mocked(fetch).mockImplementation(async () => new Response([
    { candidates: [{ content: { parts: [{ text: "Sleep fell [S1.1]." }] } }] },
    { candidates: [{ finishReason: "STOP" }], usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 200 }, modelVersion: "gemini-3.9-flash" },
  ].map((event) => `data: ${JSON.stringify(event)}\n\n`).join("")));
  const events = await eventsOf(await ask());

  // Named only after the text, so the label is corrected, and nothing else is.
  const [first, second, ...more] = events.filter(({ type }) => type === "meta");
  expect(second).toEqual({ ...first, model: "gemini-3.9-flash" });
  expect(more).toEqual([]);
  expect(mocks.createMessage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    data: expect.objectContaining({ provider: "GEMINI", model: "gemini-3.9-flash" }),
  }));
  expect(await entry()).toMatchObject({ model: "gemini-3.9-flash" });
});

it("saves an interrupted project chat reply with the model that answered, even when it is named last", async () => {
  mocks.preferred.value = "GEMINI";
  vi.mocked(fetch).mockImplementation(async () => new Response([
    { candidates: [{ content: { parts: [{ text: "Sleep fell [S1.1]. Attention" }] } }] },
    { candidates: [{ finishReason: "MAX_TOKENS" }], usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 200 }, modelVersion: "gemini-3.9-flash" },
  ].map((event) => `data: ${JSON.stringify(event)}\n\n`).join("")));
  const events = await eventsOf(await ask());

  expect(events.map(({ type }) => type)).toContain("interrupted");
  expect(events.filter(({ type }) => type === "meta").at(-1)).toMatchObject({ model: "gemini-3.9-flash" });
  expect(mocks.createMessage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    data: expect.objectContaining({ provider: "GEMINI", model: "gemini-3.9-flash" }),
  }));
});

describe.each(providers)("a %s project chat turn", (provider, credits, geminiCalls) => {
  it.each(["output limit", "provider error", "connection lost"] as const)("costs nothing when no usable text is left (%s)", async (ending) => {
    answers(provider, "Attention", ending);
    const events = await eventsOf(await ask());

    expect(fetch).toHaveBeenCalledOnce();
    expect(events).toContainEqual(expect.objectContaining({ type: "error", clearReply: true }));
    expect(mocks.createMessage).not.toHaveBeenCalled();
    await expectFree(events, geminiCalls);
  });

  it.each(["complete", "output limit"] as const)("costs nothing when the reply could not be saved (%s)", async (ending) => {
    answers(provider, "Sleep fell [S1.1]. Attention", ending);
    mocks.createMessage.mockRejectedValue(new Error("database down"));
    const events = await eventsOf(await ask());

    expect(mocks.createMessage).toHaveBeenCalledOnce();
    expect(events.map((event) => event.type)).toContain("error");
    await expectFree(events, geminiCalls);
    // What the provider was sent and wrote is still on record.
    expect(await entry()).toMatchObject({ provider, inputTokens: 1000, outputTokens: 200 });
  });

  it.each(["complete", "output limit"] as const)("is charged when the student deleted the chat while it streamed (%s)", async (ending) => {
    answers(provider, "Sleep fell [S1.1]. Attention", ending);
    // Nothing in the error says why: only the missing chat does.
    mocks.createMessage.mockRejectedValue(new Error("could not save"));
    mocks.findSession.mockResolvedValue(null);
    const events = await eventsOf(await ask());

    expect(events.map((event) => event.type)).toContain("error");
    expect(await period()).toMatchObject({ spentCredits: 40 + credits, reservedCredits: 0, geminiRequests: 3 + geminiCalls });
    // Looked up as this student's chat in this project, so a deleted project counts too.
    expect(mocks.findSession).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      where: expect.objectContaining({ id: "chat", userId: "owner", researchProjectId: "project", researchProject: { userId: "owner" } }),
    }));
    expect(events.at(-1)).toMatchObject({ type: "usage", usage: { usedCredits: 40 + credits } });
  });

  it("guard: a foreign-key error alone doesn't charge while the chat still exists", async () => {
    answers(provider, "Sleep fell [S1.1].", "complete");
    mocks.createMessage.mockRejectedValue(Object.assign(new Error("Foreign key constraint violated"), { code: "P2003" }));

    await expectFree(await eventsOf(await ask()), geminiCalls);
  });

  it("guard: costs nothing when the check for the chat fails too", async () => {
    answers(provider, "Sleep fell [S1.1].", "complete");
    mocks.createMessage.mockRejectedValue(new Error("database down"));
    mocks.findSession.mockRejectedValue(new Error("database down"));

    await expectFree(await eventsOf(await ask()), geminiCalls);
  });

  it("guard: costs nothing when no usable text is left, even if the chat was deleted", async () => {
    answers(provider, "Attention", "output limit");
    mocks.findSession.mockResolvedValue(null);

    await expectFree(await eventsOf(await ask()), geminiCalls);
  });

  it.each([["complete", "saved"], ["output limit", "interrupted"]] as const)("guard: is charged when the reply is kept (%s)", async (ending, type) => {
    answers(provider, "Sleep fell [S1.1]. Attention", ending);
    const events = await eventsOf(await ask());

    expect(events.map((event) => event.type)).toContain(type);
    expect(await period()).toMatchObject({ spentCredits: 40 + credits, reservedCredits: 0, geminiRequests: 3 + geminiCalls });
    expect(events.at(-1)).toMatchObject({ type: "usage", usage: { usedCredits: 40 + credits } });
  });

  it("guard: costs what it did before when a reply that broke off is kept", async () => {
    answers(provider, "Sleep fell [S1.1]. Attention", "connection lost");
    const events = await eventsOf(await ask());
    const spent = Number((await entry()).actualCredits);

    expect(events.map((event) => event.type)).toContain("interrupted");
    // Gemini reports nothing for a stream that breaks off; the others are estimated.
    expect(spent > 0).toBe(provider !== "GEMINI");
    expect(await period()).toMatchObject({ spentCredits: 40 + spent, reservedCredits: 0, geminiRequests: 3 + geminiCalls });
  });

  it("guard: is saved and charged when the student closes the page part-way", async () => {
    let finish = () => {};
    answers(provider, "Sleep fell [S1.1].", "complete", new Promise((resolve) => { finish = resolve; }));
    const reader = (await ask()).body!.getReader();
    let seen = "";
    while (!seen.includes("Sleep fell")) seen += new TextDecoder().decode((await reader.read()).value);
    await reader.cancel();
    finish();

    await vi.waitFor(async () => expect(await entry()).toMatchObject({ status: "SETTLED", actualCredits: credits }));
    expect(mocks.createMessage.mock.calls[0][0].data.content).toBe("Sleep fell [@source-1#f1].");
    expect(await period()).toMatchObject({ spentCredits: 40 + credits, reservedCredits: 0 });
  });
});
