import { gunzipSync } from "node:zlib";
import http from "node:http";
import type { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createDatabase } from "./support/database";
import { serveRoute } from "./support/download-server";
import { buildOldExport } from "./support/old-account-export";

// The three downloads, sent in pieces: the same files as before, whatever their
// size, and never a short file that looks whole. The real routes, limits and
// schema, and Next's own code for sending; only sign-in is faked.

vi.setConfig({ testTimeout: 60_000 });

const mocks = vi.hoisted(() => ({ databaseUrl: "" }));
const user = { id: "sam", timeZone: "Asia/Manila" };

vi.mock("@/src/lib/config/env", () => ({
  isProduction: false,
  env: { get databaseUrl() { return mocks.databaseUrl; }, rateLimitHmacKey: "x".repeat(32) },
}));
vi.mock("@/src/lib/config/public-env", () => ({ publicEnv: {} }));
vi.mock("@/src/server/guards/require-api-user", () => ({
  requireApiUser: async () => ({ ok: true, appUser: user, finalizeResponse: (response: Response) => { response.headers.append("set-cookie", "session=renewed"); return response; } }),
}));

const MB = 1_000_000;
const NOW = new Date("2026-12-29T17:30:00Z");
const at = (seconds: number) => new Date(NOW.getTime() - 1_000_000_000 + seconds * 1_000);
/** Everything JSON or a cut could break. */
const ODD = 'He said "no" \\ 👩‍🎓🇵🇭 é\u2028\u0001\t\r\nline two</script>';

let db: PGlite;
let server: PGLiteSocketServer;
let prisma: PrismaClient;
let pool: { end(): Promise<void>; on(event: "connect", listener: (client: Client) => void): void };
type Answer = { rows: unknown[] };
type Client = { query(...args: unknown[]): Promise<Answer> };

/** What went to the database and what came back, counted at the driver. */
const read = { statements: 0, bytes: 0, texts: [] as string[], fail: null as null | ((sql: string) => boolean), before: null as null | ((sql: string) => Promise<unknown> | undefined) };

function count(client: Client) {
  const query = client.query.bind(client);
  client.query = (...args: unknown[]) => {
    const sql = typeof args[0] === "string" ? args[0] : String((args[0] as { text?: string }).text);
    read.statements += 1;
    read.texts.push(sql);
    const seen = (result?: Answer) => { read.bytes += Buffer.byteLength(JSON.stringify(result?.rows ?? [])); };
    const waiting = read.before?.(sql);
    if (waiting) {
      // Something happens in the library just before this is read.
      const go = () => query(...args) as unknown as Promise<Answer>;
      const answer = waiting.then(go);
      return (typeof args.at(-1) === "function" ? undefined : answer) as never;
    }
    const refused = read.fail?.(sql) ? new Error(`lost the connection reading ${ODD}`) : null;
    const done = args.at(-1);
    if (typeof done === "function") {
      if (refused) { done(refused); return undefined as never; }
      return query(...args.slice(0, -1), (error: unknown, result: Answer) => { seen(result); done(error, result); });
    }
    if (refused) return Promise.reject(refused);
    return query(...args).then((result) => { seen(result); return result; });
  };
}

beforeAll(async () => {
  db = await createDatabase();
  server = new PGLiteSocketServer({ db, port: 0, host: "127.0.0.1", maxConnections: 20 });
  await server.start();
  mocks.databaseUrl = `postgresql://postgres@${server.getServerConn()}/postgres?sslmode=disable`;
  ({ prisma } = await import("@/src/lib/db/client"));
  pool = (globalThis as unknown as { pgPool: typeof pool }).pgPool;
  pool.on("connect", count);
  await prisma.$queryRaw`SELECT 1`;
}, 60_000);
afterAll(async () => { await pool?.end(); await server?.stop(); await db?.close(); });

const servers: { close(): Promise<void> }[] = [];
afterEach(async () => { vi.useRealTimers(); for (const one of servers.splice(0)) await one.close(); });
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  read.fail = read.before = null;
  for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  await db.exec('TRUNCATE "User", "RateLimitBucket" CASCADE');
  await prisma.user.create({ data: {
    id: "sam", authUserId: "auth", email: "sam@example.test", displayName: ODD, timeZone: "Asia/Manila",
    onboardingCompleted: true, onboardingCompletedAt: at(1), agreedVersion: "2026-12-25", agreedAt: at(2), createdAt: at(0),
  } });
  await prisma.user.create({ data: { id: "lee", email: "lee@example.test" } });
  await prisma.document.create({ data: { id: "lees", userId: "lee", title: "Lee's", content: "Lee's words" } });
  await prisma.flashcardSet.create({ data: { id: "lees-deck", userId: "lee", title: "Lee's", cards: { create: { id: "lees-card", prompt: "Lee's", answer: "Lee's", position: 0 } } } });
  await prisma.quizSet.create({ data: {
    id: "lees-quiz", userId: "lee", title: "Lee's", model: "m", documentId: "lees", sourceDocumentIds: [], attempts: { create: { id: "lees-try", correctAnswers: 0, totalQuestions: 1, answers: [{ by: "Lee's" }] } },
    questions: { create: { id: "lees-question", prompt: "Lee's", choices: ["Lee's", "b", "c", "d"], correctChoice: 0, explanation: "Lee's", position: 0 } },
  } });
  await prisma.chatSession.create({ data: { id: "lees-chat", userId: "lee", title: "Lee's", messages: { create: { id: "lees-message", role: "USER", content: "Lee's" } } } });
  await prisma.usagePeriod.create({ data: { id: "lees-day", userId: "lee", dayKey: "day1", periodEnd: at(1), entries: { create: { id: "lees-entry", userId: "lee", feature: "CHAT", status: "SETTLED", estimatedCredits: 5, model: "Lee's", expiresAt: at(3) } } } });
  await prisma.problemReport.create({ data: { id: "lees-report", userId: "lee", text: "Lee's words", path: "/lees" } });
  read.statements = read.bytes = read.texts.length = 0;
});

/** One of everything a student can own, with every column filled in at least once. */
async function everyKind() {
  await prisma.userPreference.create({ data: { userId: "sam", createdAt: at(1), updatedAt: at(2) } });
  await prisma.collection.createMany({ data: ["b", "a"].map((id, n) => ({ id, userId: "sam", name: `${id} ${ODD}`, createdAt: at(n), updatedAt: at(9) })) });
  await prisma.document.createMany({ data: Array.from({ length: 4 }, (_, n) => ({
    id: `doc${9 - n}`, userId: "sam", title: `Document ${n} ${ODD}`, content: ODD.repeat(20), sourceType: "PDF" as const, origin: "CHAT_ATTACHMENT" as const,
    contentHash: `hash${n}`, extractedText: ODD.repeat(100), extractionStatus: "READY" as const, extractionCharCount: 7, extractedAt: at(3), storageBucket: "documents",
    storagePath: `sam/${n}.pdf`, originalFileName: `${ODD}.pdf`, fileMimeType: "application/pdf", fileSizeBytes: 12, pageCount: 3, collectionId: "a", createdAt: at(n), updatedAt: at(8),
  })) });
  await prisma.document.create({ data: { id: "typed", userId: "sam", title: "", content: "", createdAt: at(5) } });
  const made = { model: "gemini", provider: "GEMINI" as const, degradedGrounding: true, generationCount: 2 };
  await prisma.summary.createMany({ data: [9, 8].map((n) => ({ ...made, id: `sum${n}`, userId: "sam", documentId: `doc${n}`, content: ODD, editedAt: at(4), createdAt: at(20 - n), updatedAt: at(30) })) });
  await prisma.flashcardSet.createMany({ data: [
    { ...made, id: "deck2", userId: "sam", title: ODD, documentId: "doc9", createdAt: at(1) }, { id: "deck1", userId: "sam", title: "No cards", createdAt: at(2) },
    { id: "deck0", userId: "sam", title: "By hand", createdAt: at(3) },
  ] });
  // Made in one go, so all at the same moment: the order they were made in is the order of the deck.
  for (const flashcardSetId of ["deck0", "deck2"]) {
    await prisma.flashcard.createMany({ data: Array.from({ length: 12 }, (_, position) => ({
      id: `${flashcardSetId}-${99 - position}`, flashcardSetId, prompt: `${position} ${ODD}`, answer: ODD, position, editedAt: at(6), dueAt: at(7), intervalDays: 3, easeFactor: 2.36, repetitions: 4, lastReviewedAt: at(8), firstReviewedAt: at(8), createdAt: at(4),
    })) });
  }
  await prisma.quizSet.createMany({ data: [
    { ...made, id: "quiz2", userId: "sam", title: ODD, documentId: "doc9", sourceDocumentIds: [], createdAt: at(1) },
    { ...made, id: "quiz1", userId: "sam", title: "Collection", collectionId: "a", sourceDocumentIds: ["doc9", "gone"], createdAt: at(2) },
  ] });
  for (const quizSetId of ["quiz1", "quiz2"]) {
    await prisma.quizQuestion.createMany({ data: Array.from({ length: 3 }, (_, position) => ({ id: `${quizSetId}-${9 - position}`, quizSetId, prompt: ODD, choices: [ODD, "b", "", "d"], correctChoice: 1, explanation: ODD, position, editedAt: at(5), createdAt: at(4) })) });
  }
  await prisma.quizAttempt.createMany({ data: [2, 1].map((n) => ({ id: `try${n}`, quizSetId: "quiz2", correctAnswers: n, totalQuestions: 3, answers: [{ [ODD]: n, deep: { list: [1.5, null, true] } }], createdAt: at(50 - n) })) });
  await prisma.researchProject.createMany({ data: ["p2", "p1"].map((id, n) => ({
    id, userId: "sam", title: ODD, field: "Education", archivedAt: at(9), topic: ODD, researchQuestion: ODD, subQuestions: [ODD], scope: { place: ODD }, variables: [], hypotheses: [{ a: null }],
    questionEditedAt: at(3), coachOutput: { b: 1, a: [2] }, coachGeneratedAt: at(3), createdAt: at(n),
  })) });
  await prisma.researchSource.createMany({ data: ["s2", "s1"].map((id, position) => ({
    id, projectId: "p1", userId: "sam", position, authors: [{ family: ODD }], year: 2020, title: ODD, publication: "J", doi: "10.1/x", url: "https://example.test", publisher: "P", volume: "1", issue: "2", pages: "3-4",
    metadataVerified: true, relevance: 4, exclusionReason: ODD, abstract: ODD, sourceCard: { findings: [{ id: "f1", claim: ODD }] }, cardModel: "m", cardProvider: "GROQ" as const, cardGeneratedAt: at(4), cardEditedAt: at(5),
    origin: "DISCOVERED" as const, externalSource: "arxiv", externalId: "1", externalFetchedAt: at(1), aiDetailsClaimedAt: at(2), documentId: "doc9", access: "FULL_TEXT" as const, createdAt: at(position),
  })) });
  await prisma.researchSection.createMany({ data: [["p2", 1], ["p1", 2], ["p1", 0], ["p1", 1]].map(([projectId, order], n) => ({
    id: `sec${n}`, projectId: String(projectId), userId: "sam", order: Number(order), slot: "intro", title: ODD, brief: { argument: ODD }, wordTarget: 900, generationCount: 1, briefEditedAt: at(1), briefProvider: "GEMINI" as const,
    briefWasBackup: false, studentContent: ODD, aiContent: ODD, aiFirstUsedAt: at(2), aiContentMode: "DRAFT" as const, aiStrongestMode: "DRAFT" as const, aiPackSourceIds: ["s1"], aiProvider: "GROQ" as const, aiWasBackup: true,
    format: "table", formatOptions: { rows: 2 }, aiContentFormat: "table", aiDiagram: { items: [ODD] },
  })) });
  await prisma.researchSection.update({ where: { id: "sec1" }, data: { parentId: "sec2", sources: { connect: [{ id: "s1" }, { id: "s2" }] } } });
  await prisma.researchNote.createMany({ data: ["n2", "n1"].map((id, position) => ({ id, projectId: "p1", userId: "sam", content: ODD, pageRef: "p. 1", themeTag: ODD, position, sourceId: "s1", sectionId: "sec1", createdAt: at(position) })) });
  await prisma.researchArtifact.createMany({ data: (["THEME_MAP", "OUTLINE"] as const).map((kind, n) => ({ id: `art${9 - n}`, kind, projectId: "p1", userId: "sam", content: { [ODD]: [1, { z: 0 }] }, ...made, wasBackup: true, editedAt: at(2), sourceIds: ["s1"], createdAt: at(n) })) });
  await prisma.chatSession.createMany({ data: [
    { id: "chat3", userId: "sam", title: ODD, mode: "DOCUMENT", pinned: true, documentId: "doc9", createdAt: at(1) }, { id: "chat2", userId: "sam", title: "Empty", surface: "WIDGET", createdAt: at(2) },
    { id: "chat1", userId: "sam", title: "Project", mode: "RESEARCH", researchProjectId: "p1", createdAt: at(3) },
  ] });
  await prisma.chatMessage.createMany({ data: ["chat1", "chat3"].flatMap((sessionId, s) => [3, 2, 1].map((n) => ({
    id: `${sessionId}-${n}`, sessionId, role: n % 2 ? "USER" as const : "ASSISTANT" as const, content: ODD, model: "m", provider: "OPENROUTER" as const, degradedGrounding: true, researchSourceIds: ["s1", "s2"],
    attachedDocumentId: "doc9", attachedDocumentTitle: ODD, quizSetId: "quiz2", createdAt: at(100 + s - n),
  }))) });
  await prisma.chatReplyFlag.createMany({ data: ["chat1-2", "chat3-2"].map((messageId, n) => ({ id: `flag${n}`, messageId, userId: "sam", reason: "OTHER" as const, note: ODD, question: ODD, replyText: ODD, sourceIds: ["s1"], provider: "GROQ" as const, model: "m", createdAt: at(200 + n) })) });
  await prisma.problemReport.createMany({ data: [1, 2].map((n) => ({ id: `report${n}`, userId: "sam", text: ODD, path: "/study", reference: "7f3a", messageId: "chat1-2", createdAt: at(300 + n) })) });
  await prisma.progressEvent.createMany({ data: [2, 1].map((n) => ({ id: `event${n}`, userId: "sam", type: "SUMMARY_SAVED" as const, documentId: "doc9", metadata: { cards: n, title: ODD }, createdAt: at(10 - n) })) });
  await prisma.usagePeriod.createMany({ data: ["day2", "day1"].map((id, n) => ({ id, userId: "sam", dayKey: id, periodEnd: at(n), createdAt: at(n) })) });
  await prisma.usageEntry.createMany({ data: ["day1", "day2"].flatMap((periodId) => [2, 1].map((n) => ({
    id: `${periodId}-${n}`, periodId, userId: "sam", feature: "CHAT" as const, status: "SETTLED" as const, estimatedCredits: 5, actualCredits: 4, inputTokens: 3, outputTokens: 2, tokensMeasured: true, provider: "GEMINI" as const, model: "m", geminiCalls: 1, expiresAt: at(3), createdAt: at(9 - n), settledAt: at(4),
  }))) });
}

/** `count` documents with 400,000 characters of text each, the most Thales keeps of a PDF. */
const longDocuments = (count: number, text = "Sleep helps recall, say the students. ".repeat(10_600).slice(0, 400_000)) =>
  db.query(`INSERT INTO "Document" (id, "userId", title, content, "extractedText", "createdAt", "updatedAt")
    SELECT 'long' || lpad(n::text, 4, '0'), 'sam', 'Long ' || n, '', $1, timestamp '2026-01-01' + n * interval '1 second', now() FROM generate_series(1, $2::int) n`, [text, count]);

const everything = async () => (await import("@/app/api/export/route")).GET;
const request = () => new NextRequest("http://localhost/api/export");
/** Every piece, as the browser is sent them. */
async function pieces(response: Response, between: (n: number) => unknown = () => {}) {
  const all: Uint8Array[] = [];
  for await (const piece of response.body! as unknown as AsyncIterable<Uint8Array>) {
    all.push(piece);
    await between(all.length);
  }
  return all;
}
const joined = (all: Uint8Array[]) => new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(all));
const oldFile = async () => JSON.stringify(await buildOldExport(prisma, "sam"), null, 2);

describe("export everything", () => {
  it.each(["a library with one of everything", "an account with nothing in it"])("is the very same file as before for %s", async (what) => {
    if (what.includes("everything")) await everyKind();
    const old = await oldFile();
    const file = await (await (await everything())(request())).text();

    expect(file).toBe(old);
    const library = JSON.parse(file) as Record<string, Record<string, unknown>[]>;
    expect(file).not.toMatch(/lee/i);
    if (!what.includes("everything")) return;
    // The comparison means something only when no list and no column is empty.
    const lists = Object.entries(library).filter(([, value]) => Array.isArray(value));
    expect(lists).toHaveLength(15);
    const nested = ["cards", "questions", "attempts", "messages", "entries", "sources"].map((key) =>
      [key, lists.flatMap(([, rows]) => rows).flatMap((row) => (row[key] ?? []) as Record<string, unknown>[])] as const);
    for (const [name, rows] of [...lists, ...nested]) {
      expect(rows.length, name).toBeGreaterThan(1);
      for (const key of Object.keys(rows[0]!)) expect(rows.some((row) => row[key] !== null), `${name}.${key}`).toBe(true);
    }
  });

  it("asks for the owner in every read of a record, those inside another record too", async () => {
    await everyKind();
    read.texts.length = 0;
    await (await (await everything())(request())).text();
    for (const table of ["Flashcard", "QuizQuestion", "QuizAttempt", "ChatMessage", "UsageEntry", "Document", "ResearchSection"]) {
      const reads = read.texts.filter((sql) => sql.includes(`FROM "public"."${table}"`));
      expect(reads.length, table).toBeGreaterThan(0);
      for (const sql of reads) expect(sql.slice(sql.indexOf(" WHERE ")), table).toContain('"userId" = ');
    }
  });

  it("keeps the file name, the headers, the renewed session and the limit on how often", async () => {
    const GET = await everything();
    const answer = await GET(request());
    // 1:30 AM on the 30th for a student in Manila.
    expect([...answer.headers]).toEqual([
      ["cache-control", "no-store, private"], ["content-disposition", 'attachment; filename="thales-export-2026-12-30.json"'],
      ["content-type", "application/json; charset=utf-8"], ["set-cookie", "session=renewed"],
    ]);
    await answer.text();
    for (let n = 2; n <= 5; n += 1) expect((await (await GET(request())).text()).length).toBeGreaterThan(100);
    read.texts.length = 0;

    const refused = await GET(request());
    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).toBe("1800");
    expect(await refused.json()).toEqual({ message: "Too many exports. Try again later." });
    // Refused before anything of the library is read.
    expect(read.texts.filter((sql) => !sql.includes("RateLimitBucket"))).toEqual([]);
  });

  it("is sent in pieces of at most 1 MB, never cut inside a character", async () => {
    await longDocuments(3, "👩‍🎓é".repeat(66_000));
    const old = await oldFile();
    const all = await pieces(await (await everything())(request()));

    expect(joined(all)).toBe(old);
    expect(Math.max(...all.map(({ byteLength }) => byteLength))).toBeLessThanOrEqual(MB);
    expect(all.length).toBeGreaterThan(4);
    for (const piece of all) expect(() => new TextDecoder("utf-8", { fatal: true }).decode(piece)).not.toThrow();
  });

  it("reads thousands of small records in their order, each once, in few round trips", async () => {
    // Many of the same moment, across every page.
    await db.exec(`
      INSERT INTO "ProgressEvent" (id, "userId", type, "createdAt") SELECT 'e' || lpad(n::text, 5, '0'), 'sam', 'SUMMARY_SAVED', timestamp '2026-01-01' + (n / 700) * interval '1 second' FROM generate_series(1, 5000) n;
      INSERT INTO "ChatSession" (id, "userId", title, "createdAt", "updatedAt") SELECT 'c' || n, 'sam', 'Chat', timestamp '2026-01-01', now() FROM generate_series(1, 30) n;
      INSERT INTO "ChatMessage" (id, "sessionId", role, content, "createdAt") SELECT 'm' || lpad(n::text, 5, '0'), 'c' || (1 + n % 29), 'USER', 'Hello', timestamp '2026-01-01' + (n / 900) * interval '1 second' FROM generate_series(1, 6000) n;
      INSERT INTO "ChatReplyFlag" (id, "messageId", "userId", reason, question, "replyText", "createdAt", "updatedAt") SELECT 'f' || n, 'm' || lpad(n::text, 5, '0'), 'sam', 'OTHER', n::text, '', timestamp '2026-01-01' + (n / 700) * interval '1 second', now() FROM generate_series(1, 2500) n;
    `);
    const old = JSON.parse(await oldFile());
    read.statements = 0;
    const library = JSON.parse(await (await (await everything())(request())).text());

    expect(read.statements).toBeLessThan(80);
    // Records of the same moment had no fixed order; now it is that of their ids.
    const sorted = (rows: { id: string; createdAt: string }[]) => [...rows].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || (a.id < b.id ? -1 : 1));
    expect(library.progressEvents).toEqual(sorted(old.progressEvents));
    expect(library.chatSessions).toEqual(sorted(old.chatSessions.map((chat: { messages: [] }) => ({ ...chat, messages: sorted(chat.messages) }))));
    const flags = library.chatReplyFlags as { question: string; createdAt: string }[];
    expect(flags.map(({ createdAt }) => createdAt)).toEqual(old.chatReplyFlags.map(({ createdAt }: { createdAt: string }) => createdAt));
    expect(new Set(flags.map(({ question }) => question)).size).toBe(2_500);
  });

  it("downloads a library of 30 MB whole, reading only a little ahead of the student", async () => {
    await longDocuments(72);
    await db.exec(`
      INSERT INTO "ChatSession" (id, "userId", title, "createdAt", "updatedAt") VALUES ('c', 'sam', 'Chat', now(), now());
      INSERT INTO "ChatMessage" (id, "sessionId", role, content, "createdAt") SELECT 'm' || n, 'c', 'USER', repeat('word ', 200), timestamp '2026-01-01' + n * interval '1 second' FROM generate_series(1, 2000) n;
    `);
    const response = await (await everything())(request());
    await new Promise((resolve) => setTimeout(resolve, 100));
    // Nobody has read anything yet: only the account and the list of what there is.
    expect(read.bytes).toBeLessThan(MB);

    const held = { most: 0 };
    let sent = 0;
    const hash = { documents: 0, messages: 0 };
    const all: Uint8Array[] = [];
    for await (const piece of response.body! as unknown as AsyncIterable<Uint8Array>) {
      sent += piece.byteLength;
      all.push(piece);
      if (all.length % 10 === 0) await new Promise((resolve) => setTimeout(resolve, 20)); // A slow reader.
      held.most = Math.max(held.most, read.bytes - sent);
    }
    const library = JSON.parse(joined(all)) as { documents: { extractedText: string }[]; chatSessions: { messages: [] }[] };
    hash.documents = library.documents.filter(({ extractedText }) => extractedText.length === 400_000).length;
    hash.messages = library.chatSessions[0]!.messages.length;

    process.stdout.write(`\n30 MB: ${sent} bytes, ${all.length} pieces, ${read.statements} statements, at most ${held.most} bytes ahead\n`);
    expect(sent).toBeGreaterThan(30 * MB);
    expect(hash).toEqual({ documents: 72, messages: 2_000 });
    expect(held.most).toBeLessThan(3 * MB);
    // At 140 ms a round trip, far inside the host's 300 seconds.
    expect(read.statements * 0.14).toBeLessThan(30);
  });

  it("stays whole, with nothing twice, when the library changes while it is sent", async () => {
    await everyKind();
    await longDocuments(12);
    await prisma.$executeRaw`UPDATE "Document" SET "createdAt" = timestamp '2020-01-01' WHERE id LIKE 'long%'`;
    const response = await (await everything())(request());
    let changed = false;
    const all = await pieces(response, async (n) => {
      if (n !== 3) return;
      changed = true;
      // The next documents, one half read, a chat, a deck's cards made anew, an outline turned around, and new work.
      await prisma.document.deleteMany({ where: { id: { in: ["long0001", "long0008", "doc9"] } } });
      await prisma.chatSession.delete({ where: { id: "chat1" } });
      await prisma.flashcard.deleteMany({ where: { flashcardSetId: "deck0" } });
      await prisma.flashcard.create({ data: { id: "new-card", flashcardSetId: "deck0", prompt: "New", answer: "", position: 0, createdAt: new Date(NOW.getTime() + 5) } });
      // A quiz made again: its attempts go too.
      await prisma.quizQuestion.deleteMany({ where: { quizSetId: "quiz1" } });
      await prisma.quizQuestion.createMany({ data: [1, 0].map((position) => ({ id: `new-question-${position}`, quizSetId: "quiz1", prompt: "New", choices: ["a", "b", "c", "d"], correctChoice: 0, explanation: "", position, createdAt: new Date(NOW.getTime() + 5) })) });
      await prisma.$executeRaw`UPDATE "ResearchSection" SET "order" = 50 - "order"`;
      await prisma.summary.updateMany({ data: { content: "Changed" } });
      await prisma.document.create({ data: { id: "new", userId: "sam", title: "New", content: "", createdAt: new Date(NOW.getTime() + 5) } });
    });
    const library = JSON.parse(joined(all)) as Record<string, { id: string; content: string; messages: []; cards: { id: string }[]; questions: { id: string }[]; attempts: [] }[]>;
    const ids = (list: string) => library[list]!.map(({ id }) => id);

    expect(changed).toBe(true);
    expect(ids("documents")).toEqual([
      ...[1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12].map((n) => `long${String(n).padStart(4, "0")}`), "doc8", "doc7", "doc6", "typed",
    ]);
    // Its summary, deck, quiz and chat went with "doc9"; what is left is as it was when it was read.
    expect(library.summaries!.map(({ id, content }) => [id, content])).toEqual([["sum8", "Changed"]]);
    // A deck or quiz made again comes with its new cards or questions.
    expect(library.flashcardSets!.map(({ id, cards }) => [id, cards.map((card) => card.id)])).toEqual([["deck1", []], ["deck0", ["new-card"]]]);
    expect(library.quizSets!.map(({ id, questions, attempts }) => [id, questions.map((question) => question.id), attempts])).toEqual([["quiz1", ["new-question-0", "new-question-1"], []]]);
    expect(library.chatSessions!.map(({ id, messages }) => [id, messages.length])).toEqual([["chat2", 0]]);
    expect(ids("researchSections")).toEqual(["sec2", "sec3", "sec1", "sec0"]);
  });

  /** `count` decks and quizzes of 30, oldest first: d001 with d001-01 to d001-30, and q001 the same. */
  const manyDecks = (count: number) => db.exec(`
    INSERT INTO "Collection" (id, "userId", name, "createdAt", "updatedAt") SELECT 'k' || n, 'sam', 'k' || n, now(), now() FROM generate_series(1, ${count}) n;
    INSERT INTO "FlashcardSet" (id, "userId", title, "createdAt", "updatedAt") SELECT 'd' || lpad(n::text, 3, '0'), 'sam', '', timestamp '2026-01-01' + n * interval '1 second', now() FROM generate_series(1, ${count}) n;
    INSERT INTO "QuizSet" (id, "userId", title, model, "collectionId", "createdAt", "updatedAt") SELECT 'q' || lpad(n::text, 3, '0'), 'sam', '', 'm', 'k' || n, timestamp '2026-01-01' + n * interval '1 second', now() FROM generate_series(1, ${count}) n;
    INSERT INTO "Flashcard" (id, "flashcardSetId", prompt, answer, position, "createdAt") SELECT s.id || '-' || lpad(n::text, 2, '0'), s.id, '', '', n, s."createdAt" FROM "FlashcardSet" s, generate_series(1, 30) n WHERE s."userId" = 'sam';
    INSERT INTO "QuizQuestion" (id, "quizSetId", prompt, choices, "correctChoice", explanation, position, "createdAt") SELECT s.id || '-' || lpad(n::text, 2, '0'), s.id, '', '{a,b,c,d}', 0, '', n, s."createdAt" FROM "QuizSet" s, generate_series(1, 30) n WHERE s."userId" = 'sam';
  `);
  /** Made again, as the app does it: the old ones deleted and new ones made, in one step. */
  const makeAgain = (ids: string[]) => db.exec(ids.map((id) => `BEGIN;
    DELETE FROM "Flashcard" WHERE "flashcardSetId" = '${id}'; DELETE FROM "QuizQuestion" WHERE "quizSetId" = '${id}';
    INSERT INTO "Flashcard" (id, "flashcardSetId", prompt, answer, position, "createdAt") SELECT 'new-' || id, id, '', '', 0, timestamp '2026-12-29 18:00' FROM "FlashcardSet" WHERE id = '${id}';
    INSERT INTO "QuizQuestion" (id, "quizSetId", prompt, choices, "correctChoice", explanation, position, "createdAt") SELECT 'new-' || id, id, '', '{a,b,c,d}', 0, '', 0, timestamp '2026-12-29 18:00' FROM "QuizSet" WHERE id = '${id}';
    COMMIT;`).join("\n"));
  type Library = Record<string, { id: string; cards: { id: string }[]; questions: { id: string }[] }[]>;
  /** What each deck and quiz came with: its old thirty, or the ids there are. */
  const contents = (all: Uint8Array[]) => {
    const { flashcardSets, quizSets } = JSON.parse(joined(all)) as Library;
    return Object.fromEntries([...flashcardSets!, ...quizSets!].map(({ id, cards, questions }) => {
      const inside = (cards ?? questions).map((child) => child.id);
      return [id, inside.length === 30 && inside.every((child) => child.startsWith(`${id}-`)) ? 30 : inside];
    }));
  };

  it("has the new cards and questions of what is made again, listed at the start or during the download", async () => {
    await longDocuments(12);
    await manyDecks(80);
    const again = ["d005", "d079", "q005", "q079"];
    const got = contents(await pieces(await (await everything())(request()), async (n) => { if (n === 3) await makeAgain(again); }));

    expect(Object.keys(got)).toHaveLength(160);
    expect(got).toEqual({ ...Object.fromEntries(Object.keys(got).map((id) => [id, 30])), ...Object.fromEntries(again.map((id) => [id, [`new-${id}`]])) });
  });

  // 30 cards at a time, so the 1,000th is in the middle of the 34th deck, and the 2,000th in that of the 67th.
  it.each([
    ["a second read of the records", "d034", 'FROM "public"."Flashcard"', ["new-d034"]],
    ["a second list, with the deck half in the first", "d067", 'FROM "Flashcard" t', ["new-d067"]],
    ["a second list, with the deck already written", "d066", 'FROM "Flashcard" t', 30],
    ["a second list, with only its first card in the first", "d067", 'FROM "Flashcard" t', ["new-d067"], 19],
  ])("never has a part of a deck made again just before %s", async (_when, deck, sql, expected, extra = 0) => {
    await manyDecks(80);
    if (extra) await db.exec(`
      INSERT INTO "FlashcardSet" (id, "userId", title, "createdAt", "updatedAt") VALUES ('extra', 'sam', '', timestamp '2025-01-01', now());
      INSERT INTO "Flashcard" (id, "flashcardSetId", prompt, answer, position, "createdAt") SELECT 'extra-' || n, 'extra', '', '', n, timestamp '2025-01-01' FROM generate_series(1, ${extra}) n;`);
    let reads = 0;
    read.before = (text) => (text.includes(sql) && (reads += 1) === 2 ? makeAgain([deck]) : undefined);
    const got = contents(await pieces(await (await everything())(request())));

    expect(reads).toBeGreaterThan(1);
    expect(got[deck]).toEqual(expected);
    expect(Object.entries(got).filter(([id, inside]) => inside !== 30 && id !== "extra").map(([id]) => id)).toEqual(expected === 30 ? [] : [deck]);
  });

  it("asks nothing more for thousands of decks, quizzes, chats and days with nothing in them", async () => {
    await everyKind();
    const run = async () => { read.statements = 0; const library = await (await (await everything())(request())).json() as Library; return { library, statements: read.statements }; };
    const before = await run();
    await db.exec(`
      INSERT INTO "FlashcardSet" (id, "userId", title, "createdAt", "updatedAt") SELECT 'x' || n, 'sam', '', timestamp '2026-01-01', now() FROM generate_series(1, 5000) n;
      INSERT INTO "ChatSession" (id, "userId", title, "createdAt", "updatedAt") SELECT 'x' || n, 'sam', '', timestamp '2026-01-01', now() FROM generate_series(1, 5000) n;
      INSERT INTO "UsagePeriod" (id, "userId", "dayKey", "periodEnd", "createdAt", "updatedAt") SELECT 'x' || n, 'sam', 'x' || n, now(), timestamp '2026-01-01', now() FROM generate_series(1, 5000) n;
    `);
    const after = await run();
    for (const key of ["flashcardSets", "chatSessions", "usagePeriods"]) expect(after.library[key]!.length - before.library[key]!.length, key).toBe(5_000);
    const more = after.statements - before.statements;
    process.stdout.write(`\n5,000 empty decks, chats and days each: ${more} more statements\n`);
    // Reading 15,000 records themselves: lists of 2,000 and pages of 1,000.
    expect(more).toBeLessThanOrEqual(3 * (2 + 5));
  });

  it("holds no card twice when a deck whose ids take two reads is made again", async () => {
    await longDocuments(12);
    const cards = (prefix: string, count: number, second: number) => db.query(`INSERT INTO "Flashcard" (id, "flashcardSetId", prompt, answer, position, "createdAt")
      SELECT $1 || lpad(n::text, 5, '0'), 'big', '', '', n, timestamp '2026-01-01' + $3::int * interval '1 second' FROM generate_series(1, $2::int) n`, [prefix, count, second]);
    await prisma.flashcardSet.create({ data: { id: "big", userId: "sam", title: "Big" } });
    await cards("old", 2_500, 0);
    const all = await pieces(await (await everything())(request()), async (n) => {
      if (n !== 3) return;
      await prisma.flashcard.deleteMany({ where: { flashcardSetId: "big" } });
      // Saved at the last moment before the download began.
      await cards("new", 30, 60);
    });
    const { flashcardSets } = JSON.parse(joined(all)) as { flashcardSets: { cards: { id: string }[] }[] };
    expect(flashcardSets[0]!.cards.map(({ id }) => id)).toEqual(Array.from({ length: 30 }, (_, n) => `new${String(n + 1).padStart(5, "0")}`));
  });

  it.each([false, true])("breaks off when reading fails halfway, so the browser reports it (compressed: %s)", async (compress) => {
    await longDocuments(20);
    const site = await serveRoute(await everything(), { compress });
    servers.push(site);
    let documents = 0;
    read.fail = (sql) => /FROM "public"\."Document"/.test(sql) && (documents += 1) > 4;

    const answer = await fetch(site.url);
    expect(answer.status).toBe(200);
    expect(answer.headers.get("content-encoding")).toBe(compress ? "gzip" : null);
    expect(answer.headers.get("content-length")).toBeNull();
    let got = 0;
    await expect((async () => { for await (const piece of answer.body! as unknown as AsyncIterable<Uint8Array>) got += piece.byteLength; })()).rejects.toThrow("terminated");
    expect(got).toBeGreaterThan(0);

    // The log says what broke, and nothing the student wrote.
    const said = JSON.stringify([vi.mocked(console.error).mock.calls, site.ended.map((error) => [String(error), String((error as Error)?.cause)])]);
    expect(vi.mocked(console.error).mock.calls).toHaveLength(1);
    expect(said).toContain("export");
    expect(said).not.toContain("He said");
    expect(said).not.toContain("Sleep");
  });

  it("answers as any broken page does when it can't begin at all", async () => {
    read.fail = (sql) => sql.includes('"Collection"');
    await expect((await everything())(request())).rejects.toThrow();
  });

  it.each([false, true])("arrives whole and little by little over HTTP (compressed: %s)", async (compress) => {
    await everyKind();
    await longDocuments(20);
    const old = await oldFile();
    const site = await serveRoute(await everything(), { compress });
    servers.push(site);
    const arrived = await new Promise<{ headers: http.IncomingHttpHeaders; body: Buffer; early: boolean }>((resolve, reject) => {
      http.get(site.url, { headers: compress ? { "accept-encoding": "gzip" } : {} }, (res) => {
        const chunks: Buffer[] = [];
        // The first part is here before the server has finished reading.
        let early = false;
        res.once("data", () => { early = site.ended.length === 0; });
        res.on("data", (chunk: Buffer) => chunks.push(chunk)).on("end", () => resolve({ headers: res.headers, body: Buffer.concat(chunks), early })).on("error", reject);
      }).on("error", reject);
    });

    expect(arrived.early).toBe(true);
    expect(arrived.headers).toMatchObject({ "transfer-encoding": "chunked", "content-disposition": 'attachment; filename="thales-export-2026-12-30.json"' });
    expect((compress ? gunzipSync(arrived.body) : arrived.body).toString("utf8")).toBe(old);
    expect(site.ended).toEqual([null]);
  });

  it("stops reading when the student cancels", async () => {
    await longDocuments(60);
    const site = await serveRoute(await everything());
    servers.push(site);
    await new Promise<void>((resolve, reject) => {
      const asked = http.get(site.url, (res) => { res.once("data", () => { res.destroy(); resolve(); }); res.on("error", () => {}); });
      asked.on("error", reject);
    });
    await vi.waitFor(() => expect(site.ended).toEqual([null]));
    const { statements } = read;
    await new Promise((resolve) => setTimeout(resolve, 300));

    expect(read.statements).toBeLessThanOrEqual(statements + 1);
    expect(read.bytes).toBeLessThan(12 * MB);
    expect(console.error).not.toHaveBeenCalled();
  });
});

describe("the other two downloads", () => {
  it("sends one document's file in pieces, with the same text", async () => {
    await everyKind();
    const text = "👩‍🎓é, she said. ".repeat(60_000).trim();
    await prisma.document.update({ where: { id: "doc9" }, data: { content: text } });
    const { GET } = await import("@/app/api/documents/[documentId]/export/route");
    const answer = await GET(new NextRequest("http://localhost/api/documents/doc9/export"), { params: Promise.resolve({ documentId: "doc9" }) });
    const all = await pieces(answer);

    expect(answer.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(answer.headers.get("content-disposition")).toMatch(/^attachment; filename="document-0-[a-z0-9-]+-2026-12-30\.md"$/);
    expect(all.length).toBeGreaterThan(1);
    expect(Math.max(...all.map(({ byteLength }) => byteLength))).toBeLessThanOrEqual(MB);
    expect(joined(all).endsWith(`## Notes and source text\n\n${text}\n`)).toBe(true);
  });

  it("sends a project's file in pieces, with the same text", async () => {
    await everyKind();
    const text = "👩‍🎓é, she wrote. ".repeat(17_000).trim();
    await prisma.researchSection.updateMany({ where: { id: { in: ["sec1", "sec3"] } }, data: { studentContent: text, parentId: "sec2" } });
    const { GET } = await import("@/app/api/research/[projectId]/export/route");
    const answer = await GET(new NextRequest("http://localhost/api/research/p1/export"), { params: Promise.resolve({ projectId: "p1" }) });
    const all = await pieces(answer);

    expect(answer.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(all.length).toBeGreaterThan(1);
    expect(Math.max(...all.map(({ byteLength }) => byteLength))).toBeLessThanOrEqual(MB);
    expect(joined(all).split(text)).toHaveLength(3);
  });
});
