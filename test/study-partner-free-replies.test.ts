import type { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createDatabase } from "./support/database";

// What a Study Partner turn costs when it leaves nothing behind, when the page
// closes on it, and when its PDF could never fit in a day. The real route,
// action, chain, meter and schema; only sign-in, storage and the AIs' answers
// are faked.

const mocks = vi.hoisted(() => ({ databaseUrl: "" }));

vi.mock("@/src/lib/config/env", () => ({
  isProduction: false,
  env: {
    get databaseUrl() { return mocks.databaseUrl; },
    geminiApiKey: "fixture", groqApiKey: "fixture", rateLimitHmacKey: "x".repeat(32),
    geminiDailyRequests: 450, geminiStudentRequests: 40, geminiScannedReserve: 30,
  },
}));
vi.mock("@/src/lib/config/public-env", () => ({ publicEnv: {} }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`redirect ${url}`); }, notFound: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
const user = { id: "sam", timeZone: "UTC", displayName: "Sam" };
const supabase = { storage: { from: () => ({ download: async () => ({ data: new Blob(["%PDF-1.4"]), error: null }) }) } };
vi.mock("@/src/server/auth/session", () => ({ requireOnboardedAppUser: async () => user, getOptionalOnboardedAppUser: async () => user }));
vi.mock("@/src/server/guards/rate-limit", () => ({ checkRateLimit: async () => ({ ok: true }), rateLimits: {}, retryAfterSeconds: () => 1 }));
vi.mock("@/src/lib/supabase/server", () => ({ createServerSupabaseClient: async () => supabase }));
vi.mock("@/src/server/guards/require-api-user", () => ({
  requireApiUser: async () => ({ ok: true, appUser: user, finalizeResponse: (response: Response) => response, supabase }),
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
  await import("@/src/features/study-partner/actions/study-partner");
}, 60_000);
afterAll(async () => { vi.unstubAllGlobals(); await pool?.end(); await server?.stop(); await db?.close(); });

const ANSWER = "Sleep helps recall.";
const USED = { promptTokenCount: 30_000, candidatesTokenCount: 500 };
const line = (event: object) => new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`);
const part = (text: string, finishReason?: string) => ({ candidates: [{ finishReason, content: { parts: [{ text }] } }], usageMetadata: USED });
const down = () => Response.json({ error: { message: "down" } }, { status: 503 });
const whole = (text: string) => () => new Response(line(part(text, "STOP")));
/** Groq reports what it used even when the reply then breaks. */
const groqBreaksOff = (_: string, body: { stream?: boolean }) => {
  if (!body.stream) return Response.json({ choices: [{ message: { content: ANSWER }, finish_reason: "stop" }], usage: { prompt_tokens: 30_000, completion_tokens: 500 } });
  let sent = false;
  return new Response(new ReadableStream({
    pull(controller) {
      if (sent) return controller.error(new Error("terminated"));
      sent = true;
      controller.enqueue(line({ choices: [{ delta: { content: "Sleep helps" } }] }));
    },
  }, { highWaterMark: 0 }));
};
const asked: string[] = [];
type Answer = (url: string, body: { stream?: boolean }) => Response | Promise<Response>;
function ais(gemini: Answer, groq: Answer = down) {
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init: RequestInit) => {
    const url = String(input);
    const isGemini = url.includes("googleapis");
    asked.push(isGemini ? "gemini" : "groq");
    return (isGemini ? gemini : groq)(url, JSON.parse(String(init.body)));
  }));
}

beforeEach(async () => {
  vi.restoreAllMocks();
  asked.length = 0;
  for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  await db.exec('TRUNCATE "User" CASCADE');
  await prisma.user.create({ data: { id: "sam", authUserId: "sam-auth", email: "sam@example.test", onboardingCompleted: true } });
  await prisma.document.create({ data: { id: "doc", userId: "sam", title: "Sleep", content: "Sleep helps recall. ".repeat(100) } });
  await prisma.chatSession.create({ data: { id: "chat", userId: "sam", title: "Old chat" } });
});

const send = async (body: object) => {
  const { POST } = await import("@/app/api/study-partner/messages/route");
  return POST(new NextRequest("http://localhost/api/study-partner/messages", {
    method: "POST", body: JSON.stringify({ message: "What does sleep do?", ...body }), headers: { "content-type": "application/json" },
  }));
};
type Turn = { status?: number; types?: unknown[]; error: unknown; usage?: { usedCredits: number } };
const viaRoute = (extra: object) => async (body: object): Promise<Turn> => {
  const response = await send({ ...body, ...extra });
  if (response.status !== 200) {
    const { message, usage } = await response.json();
    return { status: response.status, error: message, usage };
  }
  const events = (await response.text()).trim().split("\n").map((text) => JSON.parse(text));
  return {
    status: 200, types: events.map(({ type }) => type),
    error: events.find(({ type }) => type === "error")?.message, usage: events.find(({ type }) => type === "usage")?.usage,
  };
};
const places = {
  "Study Partner": viaRoute({}),
  "the small window": viaRoute({ surface: "WIDGET" }),
  "the server action": async (body: object): Promise<Turn> => {
    const { sendStudyPartnerMessageAction } = await import("@/src/features/study-partner/actions/study-partner");
    const form = new FormData();
    for (const [name, value] of Object.entries({ message: "What does sleep do?", ...body })) form.set(name, value);
    return { error: (await sendStudyPartnerMessageAction({}, form)).message };
  },
};
const FAILED = "Study partner reply failed. Try again in a moment.";
const entry = () => prisma.usageEntry.findFirstOrThrow();
const spent = async () => (await prisma.usagePeriod.findFirstOrThrow()).spentCredits;

describe.each(Object.entries(places))("a message in %s", (place, ask) => {
  /** Nothing charged, nothing kept, and what the AI used still on record. */
  async function expectFree(turn: Turn) {
    expect(turn.error).toBeTruthy();
    if (turn.usage) expect(turn.usage.usedCredits).toBe(0);
    // A saved reply's id comes only with "done", so none is ever sent here.
    if (turn.types) expect(turn.types).not.toContain("done");
    expect(await entry()).toMatchObject({ status: "SETTLED", actualCredits: 0, inputTokens: expect.any(Number) });
    expect((await entry()).inputTokens).toBeGreaterThanOrEqual(30_000);
    expect(await prisma.usagePeriod.findFirstOrThrow()).toMatchObject({ spentCredits: 0, reservedCredits: 0 });
    expect(await prisma.chatMessage.count()).toBe(0);
  }

  it("is free when every answer is empty", async () => {
    ais(whole(""));
    await expectFree(await ask({ documentId: "doc" }));
    expect(asked).toEqual(["gemini", "groq"]);
  });

  it("is free when the answer is only blank space", async () => {
    ais(whole("  \n "));
    await expectFree(await ask({ documentId: "doc" }));
  });

  it("is free when the reply breaks off, since none of it is saved", async () => {
    ais(down, groqBreaksOff);
    const turn = await ask({ documentId: "doc" });
    if (turn.types) expect(turn.types).toContain("chunk");
    await expectFree(turn);
  });

  it("is free when the reply can't be saved", async () => {
    ais(whole(ANSWER));
    vi.spyOn(prisma.chatSession, "create").mockRejectedValue(new Error("no connection"));
    const turn = await ask({ documentId: "doc" });
    expect(turn.error).toBe(FAILED);
    await expectFree(turn);
  });

  it("is free when the reply can't be saved in a chat that is still there", async () => {
    ais(whole(ANSWER));
    vi.spyOn(prisma.chatSession, "update").mockRejectedValue(new Error("no connection"));
    await expectFree(await ask({ sessionId: "chat", documentId: "doc" }));
  });

  it("is charged as normal when the student deleted the chat meanwhile", async () => {
    ais(async () => {
      await prisma.chatSession.delete({ where: { id: "chat" } });
      return whole(ANSWER)();
    });
    const turn = await ask({ sessionId: "chat", documentId: "doc" });

    expect(turn.error).toBe(FAILED);
    expect(await spent()).toBeGreaterThan(0);
    expect((await entry()).actualCredits).toBe(await spent());
  });

  it("is free when the chat is gone and there was no answer to save either", async () => {
    ais(async () => {
      await prisma.chatSession.delete({ where: { id: "chat" } });
      return whole("")();
    });
    await expectFree(await ask({ sessionId: "chat", documentId: "doc" }));
  });

  describe("with a PDF that no day could pay for", () => {
    const addPdf = (pageCount: number) => prisma.document.create({ data: {
      id: "long", userId: "sam", title: "Handbook", content: "", sourceType: "PDF", storageBucket: "documents", storagePath: "sam/long.pdf",
      fileSizeBytes: 9_000_000, pageCount, extractedText: "Sleep helps recall. ".repeat(50), extractionStatus: "READY",
    } });
    const setDay = async (allowanceCredits: number, spentCredits = 0) => {
      const { openPeriod } = await import("@/src/features/usage/server/period");
      const { id } = await openPeriod({ userId: "sam", timeZone: "UTC" });
      await prisma.usagePeriod.update({ where: { id }, data: { allowanceCredits, spentCredits } });
    };
    const SENTENCE = /^This PDF is too long for one message: it needs about [\d,]+ credits, and a whole day is 2,000\. Nothing was spent\. Try a shorter PDF, or ask without this one\.$/;
    async function expectNothingSpent() {
      expect(asked).toEqual([]);
      expect(await prisma.usageEntry.count()).toBe(0);
      expect((await prisma.usagePeriod.findFirstOrThrow()).reservedCredits).toBe(0);
      expect(await prisma.chatMessage.count()).toBe(0);
    }

    it("says so before anything is spent", async () => {
      ais(whole(ANSWER));
      await addPdf(700);
      const turn = await ask({ documentId: "long" });

      expect(turn.error).toMatch(SENTENCE);
      if (place !== "the server action") expect(turn).toMatchObject({ status: 429, usage: { usedCredits: 0 } });
      await expectNothingSpent();
    });

    it.each([["is all spent", 2_000, 2_000], ["was opened at the old 1,000", 1_000, 0]])("says the same when today %s", async (_, allowance, used) => {
      ais(whole(ANSWER));
      await addPdf(700);
      await setDay(allowance, used);
      expect((await ask({ documentId: "long" })).error).toMatch(SENTENCE);
      await expectNothingSpent();
    });

    it("still says to wait when tomorrow would be enough", async () => {
      ais(whole(ANSWER));
      await addPdf(250);
      await setDay(2_000, 1_500);
      expect((await ask({ documentId: "long" })).error).toMatch(/^This request needs about [\d,]+ credits and you have 500 left today\./);
      await expectNothingSpent();
    });

    it("blames the question, not the PDF, when a simpler one would fit", async () => {
      ais(whole(ANSWER));
      await addPdf(300);
      const { chatDocumentSize } = await import("@/src/features/usage/domain/estimates");
      const { buildDocumentGroundingContext, documentGroundingSelect } = await import("@/src/features/documents/server/grounding");
      const { tooLongLine } = await import("@/src/features/usage/domain/chat-message-price");
      const row = await prisma.document.findUniqueOrThrow({ where: { id: "long" }, select: documentGroundingSelect });
      const document = chatDocumentSize(await buildDocumentGroundingContext(row, supabase as never));
      // So the line under the box shows a price here, and mustn't be contradicted.
      expect(tooLongLine({ provider: "GEMINI", historyChars: 0, document }, 2_000)).toBeNull();

      expect((await ask({ documentId: "long", message: "Compare REM and deep sleep." })).error)
        .toMatch(/^This question needs about 2,0\d\d credits with this PDF, and a whole day is 2,000\. Nothing was spent\. Try a shorter or simpler question\.$/);
      await expectNothingSpent();

      if (place === "the server action") await expect(ask({ documentId: "long", message: "What is sleep?" })).rejects.toThrow("redirect ");
      else expect((await ask({ documentId: "long", message: "What is sleep?" })).types).toContain("done");
    });

    it("says so even when Google's requests are used up, since waiting for them wouldn't help", async () => {
      ais(whole(ANSWER));
      await addPdf(700);
      await prisma.document.update({ where: { id: "long" }, data: { extractedText: null, extractionStatus: "INSUFFICIENT" } });
      const googleDay = await import("@/src/features/usage/server/gemini-day");
      const spy = vi.spyOn(googleDay, "readGoogleAi").mockResolvedValue({ used: 40, share: 40, left: 0, leftForScans: 0, opensAt: new Date(Date.now() + 3_600_000) } as never);
      expect((await ask({ documentId: "long" })).error).toMatch(SENTENCE);
      expect(spy).toHaveBeenCalled();
      await expectNothingSpent();
    });

    it("answers when a raised allowance is enough", async () => {
      ais(whole(ANSWER));
      await addPdf(700);
      await setDay(9_000);
      if (place === "the server action") await expect(ask({ documentId: "long" })).rejects.toThrow("redirect ");
      else expect((await ask({ documentId: "long" })).types).toContain("done");
      expect(await spent()).toBeGreaterThan(0);
    });

    it("calls typed notes that long a document", async () => {
      ais(whole(ANSWER));
      await prisma.document.update({ where: { id: "doc" }, data: { content: "sleep ".repeat(200_000) } });
      expect((await ask({ documentId: "doc" })).error).toMatch(/^This document is too long for one message: .* Try a shorter one, or ask without it\.$/);
      await expectNothingSpent();
    });
  });
});

describe.each(["WORKSPACE", "WIDGET"])("closing the page during a reply (%s)", (surface) => {
  type Rest = (controller: ReadableStreamDefaultController<Uint8Array>) => void;
  const stopped = (first: object, closed: Promise<void>, rest: Rest) => new Response(new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(line(first));
      await closed;
      rest(controller);
    },
  }));

  /** Reads until the first words are on screen, closes the page, and only then lets the AI go on. */
  async function closeMidReply(body: object, answer: (closed: Promise<void>) => Parameters<typeof ais>) {
    let goOn!: () => void;
    ais(...answer(new Promise<void>((resolve) => { goOn = resolve; })));
    const response = await send({ documentId: "doc", surface, ...body });
    const reader = response.body!.getReader();
    let seen = "";
    while (!seen.includes('"chunk"')) seen += new TextDecoder().decode((await reader.read()).value);
    await reader.cancel();
    goOn();
    await vi.waitFor(async () => expect((await entry()).status).not.toBe("RESERVED"), { timeout: 4_000 });
  }

  it.each([["a new chat", {}], ["an open one", { sessionId: "chat" }]])("still saves the whole reply and charges it, in %s", async (_, body) => {
    await closeMidReply(body, (closed) => [() => stopped(part("Sleep helps "), closed, (controller) => {
      controller.enqueue(line(part("recall.", "STOP")));
      controller.close();
    })]);

    const messages = await prisma.chatMessage.findMany({ orderBy: { role: "asc" } });
    expect(messages.map(({ role, content }) => [role, content])).toEqual([["USER", "What does sleep do?"], ["ASSISTANT", "Sleep helps recall."]]);
    expect(await entry()).toMatchObject({ status: "SETTLED", actualCredits: await spent(), inputTokens: USED.promptTokenCount });
    expect(await spent()).toBeGreaterThan(0);
    expect((await prisma.usagePeriod.findFirstOrThrow()).reservedCredits).toBe(0);
  });

  it("is free when the reply then breaks off, since nothing is saved", async () => {
    // Groq, whose first draft is counted before the reply starts.
    await closeMidReply({}, (closed) => [down, (url, request) => (request.stream
      ? stopped({ choices: [{ delta: { content: "Sleep helps" } }] }, closed, (controller) => controller.error(new Error("terminated")))
      : groqBreaksOff(url, request))]);

    expect(await prisma.chatMessage.count()).toBe(0);
    expect((await entry()).inputTokens).toBeGreaterThanOrEqual(30_000);
    expect(await spent()).toBe(0);
  });
});
