import type { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildSessionTitle } from "@/src/features/study-partner/domain/session-title";
import { createDatabase } from "./support/database";

// A new chat is named from its first message, without asking an AI. The routes,
// the chain, the meter and the schema are real; sign-in and the network are faked.

const mocks = vi.hoisted(() => ({ databaseUrl: "" }));

vi.mock("@/src/lib/config/env", () => ({
  isProduction: false,
  env: { get databaseUrl() { return mocks.databaseUrl; }, rateLimitHmacKey: "x".repeat(32), geminiApiKey: "gemini", groqApiKey: "groq" },
}));
vi.mock("@/src/lib/config/public-env", () => ({ publicEnv: {} }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ notFound: vi.fn(), redirect: vi.fn() }));
const user = { id: "sam", timeZone: "UTC" };
vi.mock("@/src/server/auth/session", () => ({
  getOptionalOnboardedAppUser: async () => user, requireOnboardedAppUser: async () => user,
}));
vi.mock("@/src/server/guards/rate-limit", () => ({
  checkRateLimit: async () => ({ ok: true }), rateLimits: {}, retryAfterSeconds: () => 1,
}));
vi.mock("@/src/server/guards/require-api-user", () => ({
  requireApiUser: async () => ({ ok: true, appUser: user, finalizeResponse: (response: Response) => response, supabase: {} }),
}));
vi.mock("@/src/lib/supabase/server", () => ({ createServerSupabaseClient: async () => ({}) }));
vi.mock("@/src/features/usage/server/gemini-day", async () => (await import("./support/open-gemini")).openGeminiDay);

let db: PGlite;
let server: PGLiteSocketServer;
let prisma: PrismaClient;
const fetchMock = vi.fn();
const isGemini = (url: unknown) => String(url).includes("googleapis");

beforeAll(async () => {
  db = await createDatabase();
  server = new PGLiteSocketServer({ db, port: 0, host: "127.0.0.1", maxConnections: 20 });
  await server.start();
  mocks.databaseUrl = `postgresql://postgres@${server.getServerConn()}/postgres?sslmode=disable`;
  ({ prisma } = await import("@/src/lib/db/client"));
  await import("@/app/api/study-partner/messages/route");
  await import("@/src/features/study-partner/actions/study-partner");
}, 60_000);
afterAll(async () => {
  await (globalThis as { pgPool?: { end(): Promise<void> } }).pgPool?.end();
  await server?.stop();
  await db?.close();
});

/** Groq answers a stream or a plain call; Gemini only streams here. */
const groqAnswer = (init: RequestInit) => JSON.parse(String(init.body)).stream
  ? new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: "Sleep helps." }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`)
  : Response.json({ choices: [{ message: { content: "An AI's own idea of a name" }, finish_reason: "stop" }], usage: { prompt_tokens: 9, completion_tokens: 9 } });

beforeEach(async () => {
  for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  fetchMock.mockReset().mockImplementation(async (url: string, init: RequestInit) => isGemini(url)
    ? new Response(`data: ${JSON.stringify({
        candidates: [{ content: { parts: [{ text: "Sleep helps." }] }, finishReason: "STOP" }],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
      })}\n\n`)
    : groqAnswer(init));
  vi.stubGlobal("fetch", fetchMock);
  await db.exec('TRUNCATE "User" CASCADE');
  await prisma.user.create({ data: { id: "sam", authUserId: "sam-auth", email: "sam@example.test", onboardingCompleted: true } });
});
afterEach(() => { vi.unstubAllGlobals(); });

const chats = () => prisma.chatSession.findMany({ select: { title: true, surface: true } });

async function send(body: object) {
  const { POST } = await import("@/app/api/study-partner/messages/route");
  const response = await POST(new NextRequest("http://localhost/api/study-partner/messages", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }));
  const events = (await response.text()).trim().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);
  return events.find(({ type }) => type === "done");
}
async function sendByForm(fields: Record<string, string>) {
  const { sendStudyPartnerMessageAction } = await import("@/src/features/study-partner/actions/study-partner");
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  return sendStudyPartnerMessageAction({}, form);
}

const QUESTION = "Why does   sleep help\nmemory, and what happens in the brain while we are asleep at night?";
const NAME = "Why does sleep help memory, and what happens in the brain whi...";

describe("the first message of a chat", () => {
  it.each(["WORKSPACE", "WIDGET"])("asks an AI once in all, and names the chat (%s)", async (surface) => {
    expect(await send({ message: QUESTION, surface })).toMatchObject({ sessionTitle: NAME });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(await chats()).toEqual([{ title: NAME, surface }]);
  });

  it("does the same without the stream", async () => {
    await sendByForm({ message: QUESTION });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(await chats()).toEqual([{ title: NAME, surface: "WORKSPACE" }]);
  });

  it("asks no more than the answer takes when Groq gives it: a draft and its rewrite", async () => {
    const answer = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, init: RequestInit) =>
      isGemini(url) ? Response.json({ error: { message: "busy" } }, { status: 503 }) : answer(url, init));
    await send({ message: QUESTION });
    expect(fetchMock.mock.calls.filter(([url]) => !isGemini(url))).toHaveLength(2);
    expect(await chats()).toEqual([{ title: NAME, surface: "WORKSPACE" }]);
  });

  it.each([
    ["the document's title when there is one", "doc", "Sleep notes"],
    ["New chat when there is none", "", "New chat"],
  ])("with nothing to read in it takes %s", async (_what, documentId, name) => {
    await prisma.document.create({ data: { id: "doc", userId: "sam", title: "Sleep notes", content: "Sleep helps." } });
    await send({ message: "\u200b", documentId });
    await sendByForm({ message: "\u200b", documentId });
    expect((await chats()).map(({ title }) => title)).toEqual([name, name]);
  });

  it.each<Record<string, string>>([{}, { documentId: "doc" }])("can't be empty, with or without a document: %j", async (fields) => {
    const { POST } = await import("@/app/api/study-partner/messages/route");
    const response = await POST(new NextRequest("http://localhost/api/study-partner/messages", { method: "POST", body: JSON.stringify({ message: "  ", ...fields }) }));
    expect(response.status).toBe(400);
    expect((await sendByForm({ message: "  ", ...fields })).message).toContain("Enter a message");
    expect(await chats()).toEqual([]);
  });
});

describe("the model a reply is shown and saved with", () => {
  it.each([
    ["from the first words", ["gemini-3.9-flash", "gemini-3.9-flash"], ["gemini-3.9-flash"]],
    ["when Google names it late", [undefined, "gemini-3.9-flash"], ["gemini-3.5-flash-lite", "gemini-3.9-flash"]],
    ["when Google doesn't say", [undefined, undefined], ["gemini-3.5-flash-lite"]],
  ])("is the one that answered, %s", async (_what, versions, shown) => {
    fetchMock.mockImplementation(async () => new Response(versions.map((modelVersion, index) => `data: ${JSON.stringify({
      candidates: [{ content: { parts: [{ text: ["Sleep ", "helps."][index] }] }, ...(index ? { finishReason: "STOP" } : {}) }],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 }, modelVersion,
    })}\n\n`).join("")));
    // Saved earlier, by the model of the time.
    await prisma.chatSession.create({ data: {
      id: "chat", userId: "sam", title: "Sleep", mode: "GENERAL",
      messages: { create: { role: "ASSISTANT", content: "Earlier.", provider: "GEMINI", model: "gemini-2.5-flash", createdAt: new Date(0) } },
    } });
    const { POST } = await import("@/app/api/study-partner/messages/route");
    const response = await POST(new NextRequest("http://localhost/api/study-partner/messages", {
      method: "POST", body: JSON.stringify({ message: QUESTION, sessionId: "chat" }),
    }));
    const events = (await response.text()).trim().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);

    expect(events.filter(({ type }) => type === "meta").map(({ model }) => model)).toEqual(shown);
    const saved = await prisma.chatMessage.findMany({ where: { role: "ASSISTANT" }, orderBy: { createdAt: "asc" }, select: { content: true, model: true } });
    expect(saved).toEqual([{ content: "Earlier.", model: "gemini-2.5-flash" }, { content: "Sleep helps.", model: shown.at(-1) }]);
    expect((await prisma.usageEntry.findMany()).map(({ model }) => model)).toEqual([shown.at(-1)]);
  });
});

describe("a name a chat already has", () => {
  const add = (title: string) => prisma.chatSession.create({ data: {
    id: "chat", userId: "sam", title, mode: "GENERAL", messages: { create: [{ role: "USER", content: "Hi" }, { role: "ASSISTANT", content: "Hello." }] },
  } });

  it("stays, also when an AI wrote it", async () => {
    await add("Sleep and Memory");
    await send({ message: QUESTION, sessionId: "chat" });
    await sendByForm({ message: QUESTION, sessionId: "chat" });
    expect(await chats()).toEqual([{ title: "Sleep and Memory", surface: "WORKSPACE" }]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("can still be changed by hand, and the next message keeps it", async () => {
    await add(NAME);
    const { renameStudyPartnerSessionAction } = await import("@/src/features/study-partner/actions/study-partner");
    expect(await renameStudyPartnerSessionAction("chat", " My exam ")).toEqual({ success: true, title: "My exam" });
    await send({ message: QUESTION, sessionId: "chat" });
    expect((await chats())[0]!.title).toBe("My exam");
  });
});

describe("buildSessionTitle", () => {
  it("keeps a short message whole and cuts a long one at 64 characters", () => {
    expect(buildSessionTitle("  What is\n\n ATP? ")).toBe("What is ATP?");
    expect(buildSessionTitle("x".repeat(64))).toBe("x".repeat(64));
    expect(buildSessionTitle("x".repeat(65))).toBe(`${"x".repeat(61)}...`);
  });

  it("never cuts an emoji in half", () => {
    expect(buildSessionTitle(`${"x".repeat(60)}😴 and more`)).toBe(`${"x".repeat(60)}...`);
    expect(buildSessionTitle(`${"x".repeat(59)}😴 and more`)).toBe(`${"x".repeat(59)}😴...`);
  });

  it("is empty when there is nothing to read", () => {
    for (const message of ["", " \n ", "\u200b", "\u200b \u2060"]) expect(buildSessionTitle(message)).toBe("");
    expect(buildSessionTitle("👨‍👩‍👧")).toBe("👨‍👩‍👧");
    expect(buildSessionTitle("?")).toBe("?");
  });
});
