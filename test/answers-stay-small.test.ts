import { isValidElement, type ReactElement, type ReactNode } from "react";
import type { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import type { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { validateStudyPartnerMessage } from "@/src/features/study-partner/domain/message";
import { createDatabase } from "./support/database";

// The host cuts off an answer above 4.5 MB, and what a page hands to the
// browser counts in it whether or not it is shown. So: only what is shown. The
// real pages and schema; only sign-in is faked.

vi.setConfig({ testTimeout: 60_000 });

const mocks = vi.hoisted(() => ({ databaseUrl: "" }));
const user = { id: "sam", timeZone: "UTC", email: "sam@example.test" };

vi.mock("@/src/lib/config/env", () => ({
  isProduction: false,
  env: { get databaseUrl() { return mocks.databaseUrl; }, rateLimitHmacKey: "x".repeat(32) },
}));
vi.mock("@/src/lib/config/public-env", () => ({ publicEnv: {} }));
vi.mock("@/src/server/auth/session", () => ({
  getOptionalOnboardedAppUser: async () => user,
  requireOnboardedAppUser: async () => user,
}));

let db: PGlite;
let server: PGLiteSocketServer;
let prisma: PrismaClient;

beforeAll(async () => {
  db = await createDatabase();
  server = new PGLiteSocketServer({ db, port: 0, host: "127.0.0.1", maxConnections: 20 });
  await server.start();
  mocks.databaseUrl = `postgresql://postgres@${server.getServerConn()}/postgres?sslmode=disable`;
  ({ prisma } = await import("@/src/lib/db/client"));
}, 60_000);
afterAll(async () => {
  await (globalThis as unknown as { pgPool?: { end(): Promise<void> } }).pgPool?.end();
  await server?.stop();
  await db?.close();
});
beforeEach(async () => {
  await db.exec('TRUNCATE "User" CASCADE');
  await prisma.user.create({ data: { id: "sam", email: user.email } });
});

/** What a page hands to one of its components, wherever it sits in the page. */
function propsOf(node: unknown, name: string): Record<string, unknown> | undefined {
  if (Array.isArray(node)) return node.map((child) => propsOf(child, name)).find(Boolean);
  if (!isValidElement(node)) {
    // Panels and the like: parts of the page in a plain object.
    return node && typeof node === "object" && Object.getPrototypeOf(node) === Object.prototype
      ? propsOf(Object.values(node), name) : undefined;
  }
  const { type, props } = node as ReactElement<Record<string, ReactNode>>;
  return typeof type === "function" && type.name === name ? props : propsOf(Object.values(props), name);
}

const ids = ["one", "two", "three"];

describe("a page hands the browser only what it shows", () => {
  it("the opened deck, not the student's other decks", async () => {
    for (const id of ids) {
      await prisma.flashcardSet.create({ data: { id, userId: "sam", title: id, cards: { create: { prompt: `${id} question`, answer: "a", position: 0 } } } });
    }
    const { default: Page } = await import("@/app/(app)/flashcards/page");
    const props = propsOf(await Page({ searchParams: Promise.resolve({ set: "two" }) }), "FlashcardsWorkspace");
    expect(props?.flashcardSets).toMatchObject([{ id: "two", cards: [{ prompt: "two question" }] }]);
  });

  it("the opened quiz, not the student's other quizzes", async () => {
    for (const id of ids) {
      await prisma.collection.create({ data: { id, userId: "sam", name: id } });
      await prisma.quizSet.create({ data: { id, userId: "sam", title: id, model: "m", collectionId: id, sourceDocumentIds: [], questions: { create: { prompt: `${id} question`, choices: ["a", "b", "c", "d"], correctChoice: 0, explanation: "e", position: 0 } } } });
    }
    const { default: Page } = await import("@/app/(app)/quizzes/page");
    const props = propsOf(await Page({ searchParams: Promise.resolve({ set: "two" }) }), "QuizzesWorkspace");
    expect(props?.quizSets).toMatchObject([{ id: "two", questions: [{ prompt: "two question" }] }]);
  });

  it("a document's form without the text of its PDF, its summary or its cards", async () => {
    const document = { id: "doc", title: "Biology", content: "my notes", storagePath: "sam/doc.pdf", originalFileName: "biology.pdf", collectionId: null };
    await prisma.document.create({ data: {
      ...document, userId: "sam", storageBucket: "documents", extractionStatus: "READY", extractedText: "the whole paper",
      summary: { create: { userId: "sam", content: "the summary", model: "m" } },
    } });
    const { default: Page } = await import("@/app/(app)/documents/[documentId]/page");
    const props = propsOf(await Page({ params: Promise.resolve({ documentId: "doc" }), searchParams: Promise.resolve({}) }), "UpdateDocumentForm");
    expect(props?.document).toEqual(document);
  });
});

it("the sidebar, on every page, gets the start of a long reply, and a student's own message whole", async () => {
  // The most a message can be, 24 KB: more than 8,000 as JavaScript counts an emoji.
  const own = `${"😀".repeat(5_300)}${"a".repeat(2_600)}end`;
  expect(validateStudyPartnerMessage(own)).toMatchObject({ ok: true });
  expect(own.length).toBeGreaterThan(13_000);
  await prisma.chatSession.create({ data: { userId: "sam", title: "Own", mode: "GENERAL", messages: { create: { role: "USER", content: own } } } });
  await prisma.chatSession.create({ data: { userId: "sam", title: "Emoji", mode: "GENERAL", messages: { create: { role: "ASSISTANT", content: `${"x".repeat(7_999)}😀 more` } } } });
  await prisma.chatSession.create({ data: { userId: "sam", title: "Papers", mode: "GENERAL", messages: { create: { role: "ASSISTANT", content: "x".repeat(60_000) } } } });
  await prisma.chatSession.create({ data: { userId: "sam", title: "Short", mode: "GENERAL", messages: { create: { role: "USER", content: "sleep and memory" } } } });
  const { listStudyPartnerSessionsForCurrentUser } = await import("@/src/features/study-partner/server/sessions");
  const chats = Object.fromEntries((await listStudyPartnerSessionsForCurrentUser()).map((chat) => [chat.title, chat.messages[0].content]));
  expect(chats).toEqual({ Papers: "x".repeat(8_000), Short: "sleep and memory", Own: own, Emoji: "x".repeat(7_999) });
});

it("a chat's paper results say whether there is an abstract, without its text; the saved card keeps it", async () => {
  await prisma.researchProject.create({ data: { id: "project", userId: "sam", title: "Sleep" } });
  const { storeResearchCard } = await import("@/src/features/research/domain/chat-reply");
  const row = {
    key: "k", provider: "arxiv" as const, externalId: "1", doi: null, title: "Sleep and recall", authors: [], year: 2020, publication: null,
    type: null, abstract: "a long abstract", citedByCount: null, isOpenAccess: true, pdfUrl: null, landingUrl: null,
  };
  const content = storeResearchCard({ kind: "papers", query: "sleep", filters: {}, results: [row as never], pages: [], failedProviders: [] });
  await prisma.chatSession.create({ data: { id: "chat", userId: "sam", title: "Chat", mode: "RESEARCH", researchProjectId: "project", messages: { create: { role: "ASSISTANT", content } } } });
  const { readProjectResearchChat } = await import("@/src/features/research/server/chats");
  const thread = await readProjectResearchChat("sam", "project", "chat");
  expect(thread?.turns[0]).toMatchObject({ card: { results: [{ title: "Sleep and recall", abstract: null, hasAbstract: true }] } });
  expect(content).toContain("a long abstract");
});
