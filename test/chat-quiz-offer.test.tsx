import type { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import type { DocumentExtractionStatus, Prisma, PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createDatabase } from "./support/database";
import { makePdf } from "./support/pdf";
import { AGREEMENT_VERSION } from "@/src/features/legal/domain/agreement";

// A quiz asked for in chat is offered with its price, and only the button
// makes it. The real route, loaders, quiz generation, meter and schema run
// here; what is faked is sign-in, file storage and the AI's network.

const mocks = vi.hoisted(() => ({ databaseUrl: "", user: "", downloads: 0, pdf: null as Uint8Array<ArrayBuffer> | null }));

vi.mock("@/src/lib/config/env", () => ({
  isProduction: false,
  env: {
    get databaseUrl() { return mocks.databaseUrl; },
    supabaseStorageBucket: "documents", supabaseServiceRoleKey: "service", rateLimitHmacKey: "x".repeat(32),
    geminiApiKey: "fixture",
    geminiDailyRequests: 1_000, geminiStudentRequests: 1_000, geminiScannedReserve: 4,
  },
}));
vi.mock("@/src/lib/config/public-env", () => ({ publicEnv: {}, supabaseUrl: "http://supabase.test", supabaseAnonKey: "anon", siteUrl: "http://localhost" }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, getAll: () => [], set: () => {}, delete: () => {} }),
}));

const supabase = vi.hoisted(() => () => ({
  auth: { getUser: async () => ({ data: { user: { id: `${mocks.user}-auth`, identities: [] } }, error: null }) },
  storage: { from: () => ({ download: async () => {
    mocks.downloads += 1;
    return mocks.pdf ? { data: new Blob([mocks.pdf]), error: null } : { data: null, error: new Error("missing") };
  } }) },
}));
vi.mock("@/src/lib/supabase/server", () => ({ createServerSupabaseClient: async () => supabase() }));
vi.mock("@/src/lib/supabase/admin", () => ({ createSupabaseAdminClient: supabase }));
vi.mock("@/src/lib/supabase/route-handler", async (original) => ({
  ...await original<typeof import("@/src/lib/supabase/route-handler")>(),
  createRouteHandlerSupabaseClient: supabase,
}));

const OUT_OF_DATE = "This offer is out of date. Ask for the quiz again.";
const GONE = "That document is gone, so this quiz can't be made.";
const CHANGED = "The price changed. Check it and try again.";

const words = (count: number, word = "sleep") => Array.from({ length: count }, (_, index) => `${word}${index}`).join(" ");
const sentence = (questions: number, title: string) => `I can make ${questions} questions from "${title}".`;

let db: PGlite;
let server: PGLiteSocketServer;
let prisma: PrismaClient;
let pool: { end(): Promise<void> } | undefined;

// Loaded after the database: it reaches the client, which connects on import.
let estimates: typeof import("@/src/features/usage/domain/estimates");

/** What the AI answers, by call. Tests swap it. */
let answer: (call: number) => Promise<Response> | Response;
const fetchMock = vi.fn();
let outputTokens: number;

function quizAnswer(name: string, count = 30) {
  return Response.json({
    candidates: [{ content: { parts: [{ text: JSON.stringify({
      questions: Array.from({ length: count }, (_, index) => ({
        prompt: `${name} asks number ${index}?`, choices: ["a", "b", "c", "d"], correctChoice: 0, explanation: "Because.",
      })),
    }) }] } }],
    usageMetadata: { promptTokenCount: 1_000, candidatesTokenCount: outputTokens },
  });
}

type Event = { type: string } & Record<string, unknown>;

async function post(body: unknown) {
  const { POST } = await import("@/app/api/study-partner/messages/route");
  const response = await POST(new NextRequest("http://localhost/api/study-partner/messages", {
    method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" },
  }));
  return response;
}

async function read(response: Response) {
  const lines = (await response.text()).trim().split("\n").map((line) => JSON.parse(line) as Event);
  return { status: response.status, events: lines, first: lines[0]!, of: (type: string) => lines.find((event) => event.type === type) };
}

type Replaces = { questions: number; attempts: number; version: string };
type Offer = { messageId: string; documentTitle: string; questions: number; credits: number; replaces?: Replaces };

const ask = async (message: string, extra: object = {}) => read(await post({ message, ...extra }));
async function offerFor(message: string, extra: object = {}) {
  const asked = await ask(message, extra);
  return { ...(asked.of("quiz_offer")!.offer as Offer), sessionId: asked.of("done")!.sessionId as string };
}
/** `warnedAbout` is the saved quiz the button's warning was about, if it had one. */
const accept = async (messageId: unknown, quotedCredits: unknown, warnedAbout?: Replaces) =>
  read(await post({ acceptQuizOffer: messageId, quotedCredits, replacedQuiz: warnedAbout?.version }));

type DocumentInput = Partial<Prisma.DocumentUncheckedCreateInput> & { id: string };
const addDocument = ({ id, ...rest }: DocumentInput, userId = "sam") =>
  prisma.document.create({ data: { id, title: "Sleep and Memory", content: words(2_000), userId, ...rest } });

const addScore = (quizSetId: string) =>
  prisma.quizAttempt.create({ data: { quizSetId, correctAnswers: 1, totalQuestions: 3, answers: {} } });

/** A quiz the student already has on a document, with its scores. */
async function addQuiz(documentId: string, { questions = 3, attempts = 2 } = {}) {
  const { id } = await prisma.quizSet.create({ data: {
    title: "Old", model: "m", documentId, userId: "sam",
    questions: { create: Array.from({ length: questions }, (_, position) => ({
      prompt: `Old ${position}?`, choices: ["a", "b"], correctChoice: 0, explanation: "Yes.", position,
    })) },
  } });
  for (let index = 0; index < attempts; index += 1) await addScore(id);
  return id;
}

/** The document page's price for this many questions, from the row as it is now. */
async function pagePrice(id: string, count = 10) {
  const row = await prisma.document.findUniqueOrThrow({ where: { id }, include: { summary: true } });
  const size = estimates.storedSourceSize({ ...row, summary: row.summary?.content ?? null, hasPdf: Boolean(row.storageBucket && row.storagePath) });
  return estimates.estimateStudySet({ size, kind: "quiz", count }).credits;
}

const messagesOf = (sessionId: string) =>
  prisma.chatMessage.findMany({ where: { sessionId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
const reply = (id: string) => prisma.chatMessage.findUniqueOrThrow({ where: { id } });
const spent = async () => (await prisma.usagePeriod.findFirst({ where: { userId: "sam" } }))?.spentCredits ?? 0;
const entries = () => prisma.usageEntry.findMany({ orderBy: { createdAt: "asc" } });

async function expectNothingRan() {
  expect(fetchMock).not.toHaveBeenCalled();
  expect(await entries()).toEqual([]);
  expect(await prisma.quizSet.count()).toBe(0);
}

/** The thread as the full page and the small window load it. */
async function fullPage(sessionId: string) {
  const { listStudyPartnerSessionSnapshotsForCurrentUser } = await import("@/src/features/study-partner/server/sessions");
  return (await listStudyPartnerSessionSnapshotsForCurrentUser(sessionId))[0]!.messages as Array<Loaded>;
}
async function smallWindow(documentId?: string) {
  const { GET } = await import("@/app/api/study-partner/widget/route");
  const response = await GET(new NextRequest(`http://localhost/api/study-partner/widget${documentId ? `?documentId=${documentId}` : ""}`));
  return ((await response.json()) as { messages: Loaded[] }).messages;
}
type Loaded = { id: string; content: string; quiz: { questionCount: number } | null; quizOffer?: unknown };

/** A turn saved straight to the database, as an older version left it. */
async function saveTurn(input: {
  request?: string; content: string; attachedDocumentId?: string | null; mode?: "RESEARCH" | "GENERAL"; userId?: string;
  reply?: Partial<Prisma.ChatMessageUncheckedCreateWithoutSessionInput>;
}) {
  const at = Date.now() - 60_000;
  const session = await prisma.chatSession.create({
    data: {
      title: "Old", userId: input.userId ?? "sam", mode: input.mode ?? "GENERAL",
      messages: { create: [
        ...(input.request === undefined ? [] : [{
          role: "USER" as const, content: input.request, attachedDocumentId: input.attachedDocumentId ?? null, createdAt: new Date(at),
        }]),
        { role: "ASSISTANT", content: input.content, createdAt: new Date(at + 1), ...input.reply },
      ] },
    },
    include: { messages: { where: { role: "ASSISTANT" } } },
  });
  return { sessionId: session.id, messageId: session.messages[0]!.id };
}

beforeAll(async () => {
  db = await createDatabase();
  server = new PGLiteSocketServer({ db, port: 0, host: "127.0.0.1", maxConnections: 20 });
  await server.start();
  mocks.databaseUrl = `postgresql://postgres@${server.getServerConn()}/postgres?sslmode=disable`;
  ({ prisma } = await import("@/src/lib/db/client"));
  estimates = await import("@/src/features/usage/domain/estimates");
  pool = (globalThis as { pgPool?: typeof pool }).pgPool;
}, 60_000);

afterAll(async () => { await pool?.end(); await server?.stop(); await db?.close(); });

beforeEach(async () => {
  for (const level of ["log", "info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  mocks.user = "sam";
  mocks.downloads = 0;
  mocks.pdf = null;
  outputTokens = 1_500;
  answer = () => quizAnswer("Gemini");
  fetchMock.mockReset().mockImplementation(async () => answer(fetchMock.mock.calls.length));
  vi.stubGlobal("fetch", fetchMock);
  await db.exec('TRUNCATE "User", "RateLimitBucket" CASCADE');
  for (const id of ["sam", "lee"]) {
    await prisma.user.create({ data: { id, authUserId: `${id}-auth`, email: `${id}@example.test`, onboardingCompleted: true, agreedVersion: AGREEMENT_VERSION, timeZone: "UTC" } });
  }
});

describe("an offer in the small window", () => {
  const offered = async (hours: number) => {
    await addDocument({ id: "doc" });
    const offer = await offerFor("Quiz me on this", { documentId: "doc", surface: "WIDGET" });
    await prisma.chatSession.update({ where: { id: offer.sessionId }, data: { updatedAt: new Date(Date.now() - hours * 3_600_000) } });
    return offer;
  };

  it("makes nothing once the chat is past 24 hours, because the chat can be deleted at any moment", async () => {
    const offer = await offered(25);

    expect(await accept(offer.messageId, offer.credits)).toMatchObject({ status: 404, first: { message: OUT_OF_DATE, closed: true } });
    await expectNothingRan();
    expect(await spent()).toBe(0);
  });

  it("still makes the quiz before that", async () => {
    const offer = await offered(23);

    expect((await accept(offer.messageId, offer.credits)).of("quiz_created")).toBeTruthy();
  });
});

describe("asking for a quiz", () => {
  it("saves the message and an offer, spends 0 and asks no AI, not even for the chat's name", async () => {
    await addDocument({ id: "doc" });
    const asked = await ask("Quiz me on this", { documentId: "doc" });
    const sessionId = asked.of("done")!.sessionId as string;
    const [question, offer] = await messagesOf(sessionId);

    expect(asked.status).toBe(200);
    expect(asked.events.map(({ type }) => type)).toEqual(["chunk", "quiz_offer", "done"]);
    expect(asked.of("chunk")!.text).toBe(sentence(10, "Sleep and Memory"));
    expect(asked.of("quiz_offer")!.offer).toEqual({
      messageId: offer!.id, documentTitle: "Sleep and Memory", questions: 10, credits: await pagePrice("doc"),
    });
    expect(asked.of("done")).toMatchObject({ sessionTitle: "Quiz me on this", documentId: "doc", documentTitle: "Sleep and Memory" });
    expect(question).toMatchObject({ role: "USER", content: "Quiz me on this", attachedDocumentId: "doc" });
    expect(offer).toMatchObject({
      role: "ASSISTANT", content: sentence(10, "Sleep and Memory"), provider: null, model: null, quizSetId: null,
    });
    await expectNothingRan();
    // No PDF, so nothing to fetch.
    expect(mocks.downloads).toBe(0);
  });

  it("shows the document page's own price", async () => {
    const document = await addDocument({ id: "doc" });
    const offer = await offerFor("Give me a quiz with 20 questions", { documentId: "doc" });
    const size = estimates.storedSourceSize({ ...document, summary: null, hasPdf: false });

    expect(offer).toMatchObject({ questions: 20, credits: estimates.studySetPrices(size, "quiz")[20] });
  });

  it("offers the number that would be made from a short text", async () => {
    await addDocument({ id: "doc", content: words(75) });
    const offer = await offerFor("Quiz me with 30 questions", { documentId: "doc" });

    expect(offer).toMatchObject({ questions: 7, credits: await pagePrice("doc", 7) });
    expect((await reply(offer.messageId)).content).toBe(sentence(7, "Sleep and Memory"));
  });

  it("reads a PDF that was never read before, so the number is right", async () => {
    mocks.pdf = makePdf({ text: words(20), pages: 3 });
    await addDocument({
      id: "doc", content: "", sourceType: "PDF", storageBucket: "documents", storagePath: "sam/doc.pdf", fileSizeBytes: mocks.pdf.length,
    });
    const offer = await offerFor("Quiz me", { documentId: "doc" });

    expect(await prisma.document.findUniqueOrThrow({ where: { id: "doc" } })).toMatchObject({ extractionStatus: "READY", pageCount: 3 });
    expect(offer.questions).toBeLessThan(10);
    expect(offer.credits).toBe(await pagePrice("doc", offer.questions));
    expect((await accept(offer.messageId, offer.credits)).of("quiz_created")).toBeTruthy();
  });

  it("adds to a chat that is already open, and keeps its name", async () => {
    await addDocument({ id: "doc" });
    const { sessionId } = await saveTurn({ request: "Hello", content: "Hi", reply: { provider: "GROQ", model: "m" } });
    const asked = await ask("Quiz me", { documentId: "doc", sessionId });

    expect(asked.of("done")).toMatchObject({ sessionId, sessionTitle: "Old" });
    expect((asked.of("quiz_offer")!.offer as Offer).messageId).toBe((await messagesOf(sessionId)).at(-1)!.id);
  });

  it("offers when the message asks for something else too", async () => {
    await addDocument({ id: "doc" });
    const asked = await ask("Summarise this, then quiz me with 5 questions", { documentId: "doc" });

    expect(asked.of("chunk")!.text).toBe(sentence(5, "Sleep and Memory"));
    await expectNothingRan();
  });

  it.each([
    "How does the quiz page work?",
    "Please help, I failed my quiz",
    "please summarise chapter 2, I have a quiz on Friday",
    "Don't quiz me, just explain osmosis",
  ])("answers a message that only mentions a quiz the ordinary way: %s", async (message) => {
    answer = () => new Response(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: "Sure." }] }, finishReason: "STOP" }] })}\n\n`);
    await addDocument({ id: "doc" });
    const asked = await ask(message, { documentId: "doc" });

    expect(asked.of("quiz_offer")).toBeUndefined();
    expect(asked.of("chunk")!.text).toBe("Sure.");
    expect(fetchMock).toHaveBeenCalled();
    expect(await entries()).toEqual([expect.objectContaining({ feature: "CHAT", status: "SETTLED" })]);
    for (const saved of await fullPage(asked.of("done")!.sessionId as string)) expect(saved.quizOffer ?? null).toBeNull();
  });

  it("never looks its reply up again, for an ordinary answer or an offer", async () => {
    answer = () => new Response(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: "Hi." }] } }] })}\n\n`);
    await addDocument({ id: "doc" });
    const create = vi.spyOn(prisma.chatSession, "create");
    const update = vi.spyOn(prisma.chatSession, "update");
    const sessionId = (await ask("Hello", { documentId: "doc" })).of("done")!.sessionId as string;
    await ask("Hello again", { documentId: "doc", sessionId });
    await offerFor("Quiz me", { documentId: "doc", sessionId });

    expect(await create.mock.results[0]!.value).toEqual({ id: sessionId });
    expect(await update.mock.results[0]!.value).toEqual({ id: sessionId });
    expect(await update.mock.results[1]!.value).toEqual({ id: sessionId });
    create.mockRestore();
    update.mockRestore();
  });

  it.each([
    ["an ordinary answer", "Hello", "WORKSPACE"],
    ["an ordinary answer in the small window", "Hello", "WIDGET"],
    ["an offer", "Quiz me", "WORKSPACE"],
    ["an offer in the small window", "Quiz me", "WIDGET"],
    ["a quiz request it can't meet", "Quiz me on Biology", "WORKSPACE"],
  ])("ends %s with the saved reply's id, in a new chat and an open one", async (_, message, surface) => {
    answer = () => new Response(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: "Hi." }] } }] })}\n\n`);
    const attached = message !== "Quiz me on Biology";
    if (attached) await addDocument({ id: "doc" });
    const extra = { surface, ...(attached && { documentId: "doc" }) };
    const first = (await ask(message, extra)).of("done")!;
    const sessionId = first.sessionId as string;
    const second = (await ask(message, { ...extra, sessionId })).of("done")!;
    const saved = (await messagesOf(sessionId)).filter(({ role }) => role === "ASSISTANT");

    expect(saved.map(({ id }) => id)).toEqual([first.messageId, second.messageId]);
  });

  it("keeps the message before its reply when both have the same time", async () => {
    answer = () => new Response(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: "Hi." }] } }] })}\n\n`);
    // Enough turns that ids in no order would show.
    for (let turn = 0; turn < 8; turn += 1) {
      const sessionId = (await ask("Hello", { surface: "WIDGET" })).of("done")!.sessionId as string;
      await prisma.chatMessage.updateMany({ where: { sessionId }, data: { createdAt: new Date() } });

      expect((await fullPage(sessionId)).map(({ content }) => content)).toEqual(["Hello", "Hi."]);
      expect((await smallWindow()).map(({ content }) => content)).toEqual(["Hello", "Hi."]);
    }
  });

  it.each([
    ["there are no documents", null, {}, /^I can only build a quiz/],
    ["none is named", { title: "Biology" }, {}, /^I build quizzes from your saved material/],
    ["the document has nothing to read", { content: " " }, { documentId: "doc" }, /^I can't build a quiz from "Sleep and Memory" yet/],
  ])("makes no offer when %s, for free", async (_, document, extra, text) => {
    if (document) await addDocument({ id: "doc", ...document });
    const asked = await ask("Quiz me", extra);

    expect(asked.events.map(({ type }) => type)).toEqual(["chunk", "done"]);
    expect(asked.of("chunk")!.text).toMatch(text);
    expect(asked.of("done")!.sessionTitle).toBe("Quiz me");
    await expectNothingRan();
    for (const message of await fullPage(asked.of("done")!.sessionId as string)) expect(message.quizOffer ?? null).toBeNull();
  });

  it("makes no offer it would have to refuse, when two documents share the title", async () => {
    await addDocument({ id: "one" });
    await addDocument({ id: "two" });
    const asked = await ask("Quiz me on Sleep and Memory");

    expect(asked.of("quiz_offer")).toBeUndefined();
    expect(asked.of("chunk")!.text).toMatch(/^You have more than one document called "Sleep and Memory"/);
    await expectNothingRan();
  });
});

describe("pressing the button", () => {
  it("makes the quiz on that same reply, for at most the price", async () => {
    await addDocument({ id: "doc" });
    const offer = await offerFor("Give me a hard quiz", { documentId: "doc" });
    outputTokens = 900_000;
    const made = await accept(offer.messageId, offer.credits);
    const quiz = await prisma.quizSet.findFirstOrThrow({ include: { questions: true } });

    expect(made.status).toBe(200);
    expect(made.events.map(({ type }) => type)).toEqual(["quiz_pending", "meta", "chunk", "quiz_created", "usage"]);
    expect(quiz).toMatchObject({ documentId: "doc", userId: "sam" });
    expect(quiz.questions).toHaveLength(10);
    expect(made.of("quiz_created")!.quiz).toMatchObject({ quizSetId: quiz.id, questionCount: 10, href: `/quizzes?set=${quiz.id}` });
    expect(await reply(offer.messageId)).toMatchObject({
      content: made.of("chunk")!.text, provider: "GEMINI", model: quiz.model, quizSetId: quiz.id, degradedGrounding: false,
    });
    expect(made.of("chunk")!.text).toContain("Your quiz on **Sleep and Memory** is ready — 10 questions.");
    expect(await messagesOf(offer.sessionId)).toHaveLength(2);
    expect(await entries()).toEqual([expect.objectContaining({
      feature: "QUIZ", status: "SETTLED", estimatedCredits: offer.credits, actualCredits: offer.credits, outputTokens: 900_000, geminiCalls: 1,
    })]);
    expect(await spent()).toBe(offer.credits);
    expect(made.of("usage")!.usage).toMatchObject({ usedCredits: offer.credits });
    // The student's own words, read again from their message.
    expect(String(fetchMock.mock.calls[0]![1].body)).toContain("The student asked for a difficult quiz");
  });

  it("charges what it cost when that is less", async () => {
    await addDocument({ id: "doc", content: words(9_000) });
    const offer = await offerFor("Quiz me", { documentId: "doc" });
    outputTokens = 10;
    await accept(offer.messageId, offer.credits);

    expect(await spent()).toBeGreaterThan(0);
    expect(await spent()).toBeLessThan(offer.credits);
  });

  it("runs nothing when the price went up, then runs at the new one", async () => {
    await addDocument({ id: "doc" });
    const offer = await offerFor("Quiz me", { documentId: "doc" });
    await prisma.document.update({ where: { id: "doc" }, data: { content: words(9_000) } });
    const price = await pagePrice("doc");
    const refused = await accept(offer.messageId, offer.credits);

    expect(price).toBeGreaterThan(offer.credits);
    expect(refused).toMatchObject({ status: 409, first: { message: CHANGED, quote: price } });
    await expectNothingRan();
    expect((await accept(offer.messageId, price)).of("quiz_created")).toBeTruthy();
  });

  it.each([undefined, null, "", 0, -5, 1.5, "abc", "1e9", [], {}, true])("runs nothing for a shown price of %j", async (quote) => {
    await addDocument({ id: "doc" });
    const offer = await offerFor("Quiz me", { documentId: "doc" });

    expect((await accept(offer.messageId, quote)).first).toEqual({ message: CHANGED, quote: offer.credits });
    await expectNothingRan();
  });

  it("makes fewer when the text got shorter, and never more than the offer says", async () => {
    await addDocument({ id: "doc", content: words(75) });
    const offer = await offerFor("Quiz me with 20 questions", { documentId: "doc" });
    await prisma.document.update({ where: { id: "doc" }, data: { content: words(3_000) } });
    const price = await pagePrice("doc", 7);
    await accept(offer.messageId, price);
    expect(await prisma.quizQuestion.count()).toBe(7);

    const second = await offerFor("Quiz me with 20 questions", { documentId: "doc" });
    await prisma.document.update({ where: { id: "doc" }, data: { content: words(50) } });
    await accept(second.messageId, second.credits, second.replaces);
    expect(await prisma.quizQuestion.count()).toBe(5);
  });

  it("refuses for lack of credits before anything runs", async () => {
    await addDocument({ id: "doc" });
    const offer = await offerFor("Quiz me", { documentId: "doc" });
    const { openPeriod } = await import("@/src/features/usage/server/period");
    await openPeriod({ userId: "sam", timeZone: "UTC" });
    await prisma.usagePeriod.updateMany({ data: { spentCredits: 2_000 } });
    const refused = await accept(offer.messageId, offer.credits);

    expect(refused.status).toBe(429);
    expect(refused.first).toMatchObject({ message: expect.stringContaining("daily AI allowance"), usage: { remainingCredits: 0 } });
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await reply(offer.messageId)).content).toBe(sentence(10, "Sleep and Memory"));
  });
});

describe("what can't be accepted", () => {
  const offerText = sentence(10, "Sleep and Memory");

  beforeEach(async () => { await addDocument({ id: "doc" }); });

  async function expectRefused(messageId: unknown) {
    expect(await accept(messageId, 999)).toMatchObject({ status: 404, first: { message: OUT_OF_DATE, closed: true } });
    await expectNothingRan();
  }

  it.each([undefined, null, "", 5, {}, "missing"])("an id of %j", async (id) => {
    // Leaving the id out altogether is an ordinary message with no text.
    if (id === undefined) expect((await accept(id, 999)).status).toBe(400);
    else await expectRefused(id);
  });

  it("another student's offer", async () => {
    const offer = await offerFor("Quiz me", { documentId: "doc" });
    await addDocument({ id: "theirs" }, "lee");
    mocks.user = "lee";

    await expectRefused(offer.messageId);
    expect((await reply(offer.messageId)).content).toBe(offerText);
  });

  it.each([
    ["an ordinary reply", { content: "Sleep helps memory.", reply: { provider: "GROQ" as const, model: "m" } }],
    ["an AI reply with the very same sentence", { content: offerText, reply: { provider: "GROQ" as const, model: "m" } }],
    ["an old AI reply with no provider saved", { content: offerText, reply: { model: "m" } }],
    ["a failed quiz", { content: "Thales is busy right now. Nothing was saved. Please come back in a little while." }],
    ["a sentence that isn't after a quiz request", { request: "Explain sleep", content: offerText }],
    ["a sentence with no message before it", { request: undefined, content: offerText }],
    ["a project chat's reply", { content: offerText, mode: "RESEARCH" as const }],
    ["another student's", { content: offerText, userId: "lee" }],
  ])("%s", async (_, turn) => {
    const { messageId, sessionId } = await saveTurn({ request: "Quiz me", attachedDocumentId: "doc", ...turn });

    await expectRefused(messageId);
    if (!("userId" in turn)) for (const message of await fullPage(sessionId)) expect(message.quizOffer ?? null).toBeNull();
  });

  it("the student's own message", async () => {
    const { sessionId } = await offerFor("Quiz me", { documentId: "doc" });
    await expectRefused((await messagesOf(sessionId))[0]!.id);
  });

  it("an offer already used shows its quiz and runs nothing again", async () => {
    const offer = await offerFor("Quiz me", { documentId: "doc" });
    await accept(offer.messageId, offer.credits);
    const before = await spent();
    const again = await accept(offer.messageId, offer.credits);

    expect(again.of("quiz_created")!.quiz).toMatchObject({ questionCount: 10 });
    expect(again.of("chunk")!.text).toBe((await reply(offer.messageId)).content);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(await entries()).toHaveLength(1);
    expect(await spent()).toBe(before);
  });

  it("a used offer whose quiz was deleted is no offer again", async () => {
    const offer = await offerFor("Quiz me", { documentId: "doc" });
    await accept(offer.messageId, offer.credits);
    await prisma.quizSet.deleteMany();

    expect(await accept(offer.messageId, 999)).toMatchObject({ status: 404, first: { message: OUT_OF_DATE, closed: true } });
    expect((await fullPage(offer.sessionId)).at(-1)).toMatchObject({ quiz: null, quizOffer: null });
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});

describe("the document the offer names", () => {
  /** The refusal, from the button and after a reload, and that nothing ran. */
  async function expectClosed(offer: { messageId: string; sessionId: string }, words: string) {
    expect(await accept(offer.messageId, 999)).toMatchObject({ status: 409, first: { message: words, closed: true } });
    expect((await fullPage(offer.sessionId)).at(-1)!.quizOffer).toEqual({ messageId: offer.messageId, closed: words });
    await expectNothingRan();
    expect((await reply(offer.messageId)).content).toBe(sentence(10, "Sleep and Memory"));
  }

  it("was renamed", async () => {
    await addDocument({ id: "doc" });
    const offer = await offerFor("Quiz me", { documentId: "doc" });
    await prisma.document.update({ where: { id: "doc" }, data: { title: "Sleep" } });
    await expectClosed(offer, OUT_OF_DATE);
  });

  it("was deleted", async () => {
    await addDocument({ id: "doc" });
    // Deleting a chat's own document deletes the chat, so this one moved on.
    const offer = await offerInMovedChat("doc");
    await prisma.document.delete({ where: { id: "doc" } });

    expect((await fullPage(offer.sessionId))[1]!.quizOffer).toEqual({ messageId: offer.messageId, closed: GONE });
    expect(await accept(offer.messageId, 999)).toMatchObject({ status: 409, first: { message: GONE, closed: true } });
    await expectNothingRan();
  });

  // Without an attached document only its title is known, and nothing says
  // whether it was deleted or renamed.
  it.each([
    ["deleted", () => prisma.document.delete({ where: { id: "doc" } })],
    ["renamed", () => prisma.document.update({ where: { id: "doc" }, data: { title: "Naps" } })],
  ])("was %s, and none was attached", async (_, change) => {
    await addDocument({ id: "doc" });
    const offer = await offerFor("Quiz me on sleep and memory");
    await change();
    await expectClosed(offer, OUT_OF_DATE);
  });

  it("was deleted, and another now fits the request", async () => {
    await addDocument({ id: "doc" });
    const offer = await offerFor("Quiz me on sleep");
    await prisma.document.delete({ where: { id: "doc" } });
    await addDocument({ id: "new", title: "Sleep in teenagers" });
    await expectClosed(offer, OUT_OF_DATE);
  });

  it("is no longer the best fit for the request", async () => {
    await addDocument({ id: "doc" });
    const offer = await offerFor("Quiz me on sleep");
    await addDocument({ id: "new", title: "Sleep" });
    await expectClosed(offer, OUT_OF_DATE);
  });

  it("can't be read any more", async () => {
    await addDocument({ id: "doc" });
    const offer = await offerFor("Quiz me", { documentId: "doc" });
    await prisma.document.update({ where: { id: "doc" }, data: { content: "" } });
    await expectClosed(offer, OUT_OF_DATE);
  });

  it("shares its title with another, and none was attached", async () => {
    await addDocument({ id: "doc" });
    const offer = await offerFor("Quiz me on sleep and memory");
    await addDocument({ id: "twin" });
    await expectClosed(offer, OUT_OF_DATE);
  });

  it("shares its title with another, and a third one was attached", async () => {
    await addDocument({ id: "doc" });
    await addDocument({ id: "third", title: "Biology" });
    const offer = await offerFor("Quiz me on sleep and memory", { documentId: "third" });
    await addDocument({ id: "twin" });
    await expectClosed(offer, OUT_OF_DATE);
  });

  it("shares its title with another, and was attached: that one is used", async () => {
    await addDocument({ id: "doc", content: words(2_000, "attached") });
    const offer = await offerFor("Quiz me on sleep and memory", { documentId: "doc" });
    // The newer one is what the title alone would pick.
    await addDocument({ id: "twin", content: words(2_000, "twin") });

    expect((await fullPage(offer.sessionId)).at(-1)!.quizOffer).toMatchObject({ credits: offer.credits });
    await accept(offer.messageId, offer.credits);
    expect(await prisma.quizSet.findMany({ select: { documentId: true } })).toEqual([{ documentId: "doc" }]);
    expect(String(fetchMock.mock.calls[0]![1].body)).toContain("attached7");
  });

  it("shares its title from the start, and was attached: the offer is for that one", async () => {
    await addDocument({ id: "doc", content: words(75) });
    await addDocument({ id: "twin" });
    expect(await offerFor("Quiz me on sleep and memory", { documentId: "doc" })).toMatchObject({ questions: 7 });
  });

  /** An offer for "doc" in a chat that has since moved to another document, so it outlives "doc". */
  async function offerInMovedChat(attached: string) {
    const offer = await offerFor("Quiz me on sleep and memory", { documentId: attached });
    await addDocument({ id: "other", title: "Biology" });
    await ask("Quiz me", { documentId: "other", sessionId: offer.sessionId });
    return offer;
  }

  it.each([
    ["deleted", GONE, () => prisma.document.delete({ where: { id: "doc" } })],
    ["renamed", OUT_OF_DATE, () => prisma.document.update({ where: { id: "doc" }, data: { title: "Naps" } })],
  ])("was attached and then %s: another with its title is not used instead", async (_, words, change) => {
    await addDocument({ id: "doc" });
    await addDocument({ id: "twin" });
    await prisma.quizSet.create({ data: {
      title: "Twin's", model: "m", documentId: "twin", userId: "sam",
      questions: { create: [{ prompt: "Kept?", choices: ["a", "b"], correctChoice: 0, explanation: "Yes.", position: 0 }] },
      attempts: { create: [{ correctAnswers: 1, totalQuestions: 1, answers: [0] }] },
    } });
    const quizzes = () => prisma.quizSet.findMany({ include: { questions: true, attempts: true } });
    const offer = await offerInMovedChat("doc");
    const before = await quizzes();
    await change();

    expect((await fullPage(offer.sessionId))[1]!.quizOffer).toEqual({ messageId: offer.messageId, closed: words });
    expect(await accept(offer.messageId, 999)).toMatchObject({ status: 409, first: { message: words, closed: true } });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await spent()).toBe(0);
    expect(await entries()).toEqual([]);
    expect(await quizzes()).toEqual(before);
    expect((await reply(offer.messageId)).content).toBe(sentence(10, "Sleep and Memory"));
  });

  it("is still used when a document with another title was attached and is gone", async () => {
    await addDocument({ id: "doc" });
    await addDocument({ id: "gone", title: "Chemistry" });
    const offer = await offerInMovedChat("gone");
    await prisma.document.delete({ where: { id: "gone" } });

    expect((await fullPage(offer.sessionId))[1]!.quizOffer).toMatchObject({ credits: offer.credits });
    expect((await accept(offer.messageId, offer.credits)).of("quiz_created")).toBeTruthy();
    expect(await prisma.quizSet.findMany({ select: { documentId: true } })).toEqual([{ documentId: "doc" }]);
  });

  it("is the one attached to that message, not what the chat has attached now", async () => {
    await addDocument({ id: "doc" });
    await addDocument({ id: "other", title: "Biology" });
    const offer = await offerFor("Quiz me", { documentId: "doc" });
    await ask("Quiz me", { documentId: "other", sessionId: offer.sessionId });

    expect((await fullPage(offer.sessionId))[1]!.quizOffer).toEqual({
      messageId: offer.messageId, documentTitle: "Sleep and Memory", questions: 10, credits: offer.credits,
    });
    await accept(offer.messageId, offer.credits);
    expect(await prisma.quizSet.findMany({ select: { documentId: true } })).toEqual([{ documentId: "doc" }]);
  });
});

describe("a document that already has a quiz", () => {
  const QUIZ_CHANGED = "This document now has a quiz or scores this would delete. Check the warning and try again.";
  const kept = () => prisma.quizSet.findMany({ include: {
    questions: { orderBy: { position: "asc" } }, attempts: { orderBy: { id: "asc" } },
  } });
  const loaded = async (sessionId: string) => (await fullPage(sessionId)).at(-1)!.quizOffer as Offer;

  beforeEach(async () => { await addDocument({ id: "doc" }); });

  it("says what a new one would replace, in the same sentence, and counts again on each load", async () => {
    const quizSetId = await addQuiz("doc");
    const offer = await offerFor("Quiz me", { documentId: "doc", surface: "WIDGET" });

    expect(offer.replaces).toMatchObject({ questions: 3, attempts: 2 });
    expect((await reply(offer.messageId)).content).toBe(sentence(10, "Sleep and Memory"));
    await addScore(quizSetId);
    expect((await loaded(offer.sessionId)).replaces).toMatchObject({ questions: 3, attempts: 3 });
    expect((await smallWindow("doc")).at(-1)!.quizOffer).toMatchObject({ replaces: { questions: 3, attempts: 3 } });
  });

  it("replaces it when that is what the warning said", async () => {
    await addQuiz("doc");
    const offer = await offerFor("Quiz me", { documentId: "doc" });
    const made = await accept(offer.messageId, offer.credits, offer.replaces);

    expect(made.of("quiz_created")!.quiz).toMatchObject({ questionCount: 10 });
    expect(made.of("chunk")!.text).toMatch(/It replaced the quiz/);
    expect(await kept()).toMatchObject([{ questions: { length: 10 }, attempts: [] }]);
  });

  it.each([
    ["got its first quiz", false, () => addQuiz("doc", { attempts: 0 })],
    ["got a new score", true, async () => { await addScore((await prisma.quizSet.findFirstOrThrow()).id); }],
    ["got another quiz of the same size", true, async () => { await prisma.quizSet.updateMany({ data: { generationCount: { increment: 1 } } }); }],
  ])("runs nothing when it %s after the offer was shown, and warns", async (_, hadQuiz, change) => {
    if (hadQuiz) await addQuiz("doc");
    const offer = await offerFor("Quiz me", { documentId: "doc" });
    await change();
    const before = await kept();
    const refused = await accept(offer.messageId, offer.credits, offer.replaces);
    const today = await loaded(offer.sessionId);

    expect(refused).toMatchObject({ status: 409, first: { message: QUIZ_CHANGED } });
    expect(refused.first.closed).toBeUndefined();
    expect(refused.first.replaces).toEqual(today.replaces);
    expect(today.replaces).toMatchObject({ questions: 3, attempts: before[0]!.attempts.length });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await entries()).toEqual([]);
    expect(await kept()).toEqual(before);
    expect((await accept(offer.messageId, offer.credits, today.replaces)).of("quiz_created")).toBeTruthy();
  });

  it.each([
    ["a new score", true, async () => { await addScore((await prisma.quizSet.findFirstOrThrow()).id); }],
    ["a first quiz", false, () => addQuiz("doc")],
  ])("keeps %s that came while the AI was writing, for 0, and warns", async (_, hadQuiz, change) => {
    if (hadQuiz) await addQuiz("doc");
    const offer = await offerFor("Quiz me", { documentId: "doc" });
    let before: Awaited<ReturnType<typeof kept>> = [];
    answer = async () => { await change(); before = await kept(); return quizAnswer("Late"); };
    const refused = await accept(offer.messageId, offer.credits, offer.replaces);
    const today = await loaded(offer.sessionId);

    expect(refused.events.map(({ type }) => type)).toEqual(["quiz_pending", "usage", "error"]);
    expect(refused.of("error")).toEqual({ type: "error", message: QUIZ_CHANGED, replaces: today.replaces });
    expect(await kept()).toEqual(before);
    expect(before[0]!.attempts).toHaveLength(hadQuiz ? 3 : 2);
    expect(await spent()).toBe(0);
    // The request was made, so it still counts.
    expect((await entries())[0]).toMatchObject({ actualCredits: 0, geminiCalls: 1 });
    answer = () => quizAnswer("Gemini");
    expect((await accept(offer.messageId, offer.credits, today.replaces)).of("quiz_created")).toBeTruthy();
  });

  it("keeps the AI's own reason when that is what failed", async () => {
    const quizSetId = await addQuiz("doc");
    const offer = await offerFor("Quiz me", { documentId: "doc" });
    answer = async () => { await addScore(quizSetId); return Response.json({ error: { message: "down" } }, { status: 503 }); };

    expect((await accept(offer.messageId, offer.credits, offer.replaces)).of("error")!.message).toMatch(/^Thales is busy right now./);
  });

  it("shows the new price and the new warning together", async () => {
    const offer = await offerFor("Quiz me", { documentId: "doc" });
    await addQuiz("doc");
    await prisma.document.update({ where: { id: "doc" }, data: { content: words(9_000) } });

    expect(await accept(offer.messageId, offer.credits)).toMatchObject({
      status: 409, first: { message: CHANGED, quote: await pagePrice("doc"), replaces: { questions: 3, attempts: 2 } },
    });
  });

  it("goes ahead when the quiz it warned about is gone, or is empty", async () => {
    await addQuiz("doc");
    const offer = await offerFor("Quiz me", { documentId: "doc" });
    await prisma.quizSet.deleteMany();
    await addQuiz("doc", { questions: 0, attempts: 0 });

    expect((await loaded(offer.sessionId)).replaces).toBeUndefined();
    expect((await accept(offer.messageId, offer.credits, offer.replaces)).of("quiz_created")).toBeTruthy();
  });

  it.each([5, {}, [], null, "made up"])("doesn't take %j for a warning", async (replacedQuiz) => {
    await addQuiz("doc");
    const offer = await offerFor("Quiz me", { documentId: "doc" });
    expect(await read(await post({ acceptQuizOffer: offer.messageId, quotedCredits: offer.credits, replacedQuiz })))
      .toMatchObject({ status: 409, first: { message: QUIZ_CHANGED } });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("when it goes wrong", () => {
  const usable = async (offer: Offer & { sessionId: string }) => {
    expect(await reply(offer.messageId)).toMatchObject({ content: sentence(10, "Sleep and Memory"), provider: null, model: null, quizSetId: null });
    expect((await fullPage(offer.sessionId)).at(-1)!.quizOffer).toMatchObject({ credits: offer.credits });
    answer = () => quizAnswer("Second try");
    expect((await accept(offer.messageId, offer.credits, offer.replaces)).of("quiz_created")).toBeTruthy();
  };

  beforeEach(async () => { await addDocument({ id: "doc" }); });

  it.each([
    ["the AI doesn't answer", () => Response.json({ error: { message: "down" } }, { status: 503 }), /^Thales is busy right now\. Nothing was saved\./, 0],
    ["the answer can't be used", () => quizAnswer("Short", 2), /Nothing was saved/, 1_000],
  ])("costs 0 and can be pressed again when %s", async (_, failure, text, inputTokens) => {
    const offer = await offerFor("Quiz me", { documentId: "doc" });
    answer = failure;
    const failed = await accept(offer.messageId, offer.credits);

    expect(failed.events.map(({ type }) => type)).toEqual(["quiz_pending", "usage", "error"]);
    expect(failed.of("error")!.message).toMatch(text);
    expect(await spent()).toBe(0);
    expect((await entries())[0]).toMatchObject({ actualCredits: 0 });
    if (inputTokens) expect((await entries())[0]).toMatchObject({ inputTokens, geminiCalls: 1 });
    await usable(offer);
  });

  it("costs 0 and leaves the old quiz alone when the quiz can't be saved", async () => {
    const first = await offerFor("Quiz me", { documentId: "doc" });
    await accept(first.messageId, first.credits);
    const before = await spent();
    const offer = await offerFor("Quiz me", { documentId: "doc" });
    const questions = await prisma.quizQuestion.findMany({ orderBy: { id: "asc" } });
    await db.exec('ALTER TABLE "ProgressEvent" RENAME TO "Gone"');
    answer = () => quizAnswer("Lost");
    const failed = await accept(offer.messageId, offer.credits, offer.replaces);
    await db.exec('ALTER TABLE "Gone" RENAME TO "ProgressEvent"');

    expect(failed.of("error")!.message).toMatch(/Nothing was saved/);
    expect(await spent()).toBe(before);
    expect(await prisma.quizQuestion.findMany({ orderBy: { id: "asc" } })).toEqual(questions);
    await usable(offer);
  });

  it.each([["has no quiz yet", false], ["already has a quiz", true]])("makes one quiz and one charge for two presses at once, when the document %s", async (_, hadQuiz) => {
    if (hadQuiz) await addQuiz("doc");
    const offer = await offerFor("Quiz me", { documentId: "doc" });
    // Neither AI answers before both were asked.
    let bothAsked = () => {};
    const together = new Promise<void>((resolve) => { bothAsked = resolve; });
    answer = async (call) => {
      if (call === 2) bothAsked();
      await together;
      return quizAnswer(`Writer ${call}`);
    };
    const press = () => accept(offer.messageId, offer.credits, offer.replaces);
    const results = await Promise.all([press(), press()]);
    const saved = await reply(offer.messageId);
    const questions = await prisma.quizQuestion.findMany();
    const charged = (await entries()).map(({ actualCredits }) => actualCredits).sort((a, b) => a - b);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(await prisma.quizSet.count()).toBe(1);
    expect(questions).toHaveLength(10);
    expect(new Set(questions.map(({ prompt }) => prompt.slice(0, 8))).size).toBe(1);
    expect(charged).toEqual([0, await spent()]);
    expect(await spent()).toBeGreaterThan(0);
    // Both windows end up showing that one quiz.
    for (const result of results) {
      expect(result.of("quiz_created")!.quiz).toMatchObject({ quizSetId: saved.quizSetId, questionCount: 10 });
      expect(result.of("chunk")!.text).toBe(saved.content);
      expect(result.of("error")).toBeUndefined();
    }
  });

  it("holds no transaction open while the AI writes", async () => {
    const offer = await offerFor("Quiz me", { documentId: "doc" });
    let open = -1;
    answer = async () => {
      // PGlite runs one transaction at a time, so this would wait for one.
      open = Number((await db.query<{ n: string }>("SELECT count(*) AS n FROM pg_locks WHERE locktype = 'transactionid'")).rows[0]!.n);
      return quizAnswer("Gemini");
    };
    await accept(offer.messageId, offer.credits);
    expect(open).toBe(0);
  });

  it("is still made, saved and charged when the student closes the page", async () => {
    const offer = await offerFor("Quiz me", { documentId: "doc" });
    let write = () => {};
    const writing = new Promise<void>((resolve) => { write = resolve; });
    answer = async () => { await writing; return quizAnswer("Gemini"); };
    const response = await post({ acceptQuizOffer: offer.messageId, quotedCredits: offer.credits });
    const reader = response.body!.getReader();
    await reader.read();
    await reader.cancel();
    write();

    await vi.waitFor(async () => expect(await spent()).toBeGreaterThan(0), { timeout: 10_000 });
    expect((await reply(offer.messageId)).quizSetId).toBe((await prisma.quizSet.findFirstOrThrow()).id);
    expect((await fullPage(offer.sessionId)).at(-1)).toMatchObject({ quiz: { questionCount: 10 }, quizOffer: null });
  });
});

describe("after a reload", () => {
  it("shows the offer with today's price, in the full page and the small window", async () => {
    await addDocument({ id: "doc" });
    const offer = await offerFor("Quiz me", { documentId: "doc", surface: "WIDGET" });
    await prisma.document.update({ where: { id: "doc" }, data: { content: words(9_000) } });
    const today = {
      messageId: offer.messageId, documentTitle: "Sleep and Memory", questions: 10, credits: await pagePrice("doc"),
    };

    expect(today.credits).toBeGreaterThan(offer.credits);
    expect((await smallWindow("doc")).at(-1)).toMatchObject({ id: offer.messageId, quizOffer: today });
    expect((await fullPage(offer.sessionId)).at(-1)).toMatchObject({ id: offer.messageId, quizOffer: today });
    await accept(offer.messageId, today.credits);
    expect((await smallWindow("doc")).at(-1)).toMatchObject({ quiz: { questionCount: 10 }, quizOffer: null });
  });

  it.each([
    ["the full page", 24, "WORKSPACE"],
    ["the small window", 30, "WIDGET"],
  ] as const)("finds the request when the offer is the first message %s loads", async (_, size, surface) => {
    await addDocument({ id: "doc" });
    const offer = await offerFor("Quiz me", { documentId: "doc", surface });
    await prisma.chatMessage.createMany({ data: Array.from({ length: size - 1 }, (_, index) => ({
      sessionId: offer.sessionId, role: index % 2 ? "ASSISTANT" as const : "USER" as const, content: `Message ${index}`,
      createdAt: new Date(Date.now() + 1_000 + index),
    })) });
    const messages = surface === "WIDGET" ? await smallWindow("doc") : await fullPage(offer.sessionId);

    expect(messages).toHaveLength(size);
    expect(messages[0]).toMatchObject({ id: offer.messageId, quizOffer: { credits: offer.credits } });
  });

  it("still opens the thread when the offers can't be looked up, without them", async () => {
    await addDocument({ id: "doc" });
    const offer = await offerFor("Quiz me", { documentId: "doc", surface: "WIDGET" });
    const failure = new Error("too slow");
    const logged = vi.mocked(console.error);
    const broken = vi.spyOn(prisma.document, "findMany").mockRejectedValue(failure);

    try {
      for (const load of [() => smallWindow("doc"), () => fullPage(offer.sessionId)]) {
        const thread = await load();
        expect(thread.map(({ content }) => content)).toEqual(["Quiz me", sentence(10, "Sleep and Memory")]);
        expect(thread.at(-1)).toMatchObject({ id: offer.messageId, quizOffer: null });
        // The small window also logs the price line it couldn't work out.
        expect(logged.mock.calls.filter(([text]) => String(text).includes("quiz offers")))
          .toEqual([["[study-partner.chat] could not look up the quiz offers:", failure]]);
        logged.mockClear();
      }
    } finally {
      broken.mockRestore();
    }
  });

  it("does not hide that the thread itself can't be read", async () => {
    const broken = vi.spyOn(prisma.chatSession, "findFirst").mockRejectedValue(new Error("database down"));
    const { getWidgetSessionForContext } = await import("@/src/features/study-partner/server/sessions");

    await expect(getWidgetSessionForContext({ userId: "sam", documentId: null }).finally(() => broken.mockRestore()))
      .rejects.toThrow("database down");
  });

  it("reads documents only for open offers, all at once", async () => {
    await addDocument({ id: "doc" });
    await addDocument({ id: "bio", title: "Biology" });
    const { sessionId } = await offerFor("Quiz me", { documentId: "doc" });
    await ask("Quiz me", { documentId: "bio", sessionId });
    await ask("Quiz me on biology", { sessionId, documentId: "" });
    const findDocuments = vi.spyOn(prisma.document, "findMany");

    expect((await fullPage(sessionId)).filter((message) => message.quizOffer)).toHaveLength(3);
    // One list of titles, one read of the texts.
    expect(findDocuments).toHaveBeenCalledTimes(2);

    findDocuments.mockClear();
    const plain = await saveTurn({ request: "Hello", content: "Hi", reply: { provider: "GROQ", model: "m" } });
    await fullPage(plain.sessionId);
    expect(findDocuments).not.toHaveBeenCalled();
    findDocuments.mockRestore();
  });

  it("asks again when the pages were counted after the offer and it costs more now, and never charges more than shown", async () => {
    mocks.pdf = makePdf();
    await addDocument({
      id: "doc", content: "", sourceType: "PDF", storageBucket: "documents", storagePath: "sam/doc.pdf", fileSizeBytes: mocks.pdf.length,
      extractionStatus: "INSUFFICIENT" satisfies DocumentExtractionStatus,
    });
    const offer = await offerFor("Quiz me", { documentId: "doc" });
    await prisma.document.update({ where: { id: "doc" }, data: { pageCount: 60 } });
    const refused = await accept(offer.messageId, offer.credits);
    const price = await pagePrice("doc");

    expect(price).toBeGreaterThan(offer.credits);
    expect(refused).toMatchObject({ status: 409, first: { quote: price } });
    expect(await entries()).toEqual([]);
    expect((await accept(offer.messageId, price)).of("quiz_created")).toBeTruthy();
    expect((await entries())[0]).toMatchObject({ estimatedCredits: price });
  });

  it.each([null, 33])("prices a scanned PDF as the document page does (pages counted: %s)", async (pageCount) => {
    mocks.pdf = makePdf();
    await addDocument({
      id: "doc", content: "", sourceType: "PDF", storageBucket: "documents", storagePath: "sam/doc.pdf", fileSizeBytes: mocks.pdf.length, pageCount,
      extractionStatus: "INSUFFICIENT" satisfies DocumentExtractionStatus,
    });
    const offer = await offerFor("Quiz me", { documentId: "doc" });

    expect(offer.credits).toBe(await pagePrice("doc"));
    expect((await accept(offer.messageId, offer.credits)).of("quiz_created")).toBeTruthy();
  });
});
