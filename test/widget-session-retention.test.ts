import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import type { Prisma, PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createDatabase } from "./support/database";

// The privacy page says small-window chats are hidden 24 hours after the last
// message, and deleted the next time anyone opens the small window after that.
// The routes, the loaders and the schema are real; sign-in, the meter and the
// AI's replies are faked.

const mocks = vi.hoisted(() => ({
  databaseUrl: "",
  held: vi.fn(),
  settle: vi.fn(),
  /** Runs while the AI is writing its reply. */
  whileReplying: async () => {},
}));

vi.mock("@/src/lib/config/env", () => ({
  isProduction: false,
  env: { get databaseUrl() { return mocks.databaseUrl; }, rateLimitHmacKey: "x".repeat(32) },
}));
vi.mock("@/src/lib/config/public-env", () => ({ publicEnv: {} }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ notFound: vi.fn(), redirect: vi.fn() }));
const user = { id: "sam", timeZone: "UTC" };
vi.mock("@/src/server/auth/session", () => ({
  getOptionalOnboardedAppUser: async () => user,
  requireOnboardedAppUser: async () => user,
}));
vi.mock("@/src/server/guards/rate-limit", () => ({
  checkRateLimit: async () => ({ ok: true }), rateLimits: {}, retryAfterSeconds: () => 1,
}));
vi.mock("@/src/server/guards/require-api-user", () => ({
  requireApiUser: async () => ({ ok: true, appUser: user, finalizeResponse: (response: Response) => response, supabase: {} }),
}));
vi.mock("@/src/features/study-partner/server/chain", () => ({
  isAnyChatProviderConfigured: () => true,
  generateChatTitle: async () => null,
  async *streamStudyPartnerReply() {
    yield { type: "meta", provider: "GROQ", model: "m", degradedGrounding: false };
    await mocks.whileReplying();
    yield { type: "chunk", text: "Sleep helps." };
  },
  async generateStudyPartnerReply() {
    await mocks.whileReplying();
    return { content: "Sleep helps.", provider: "GROQ", model: "m", degradedGrounding: false };
  },
}));
vi.mock("@/src/features/usage/server/meter", async (original) => ({
  ...await original<typeof import("@/src/features/usage/server/meter")>(),
  beginMeteredTurn: mocks.held,
  runMetered: async (_: unknown, run: () => Promise<unknown>) => ({ value: await run() }),
}));

const HOUR = 60 * 60 * 1000;
const hoursAgo = (hours: number) => new Date(Date.now() - hours * HOUR);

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
  await import("@/app/api/study-partner/widget/route");
  await import("@/src/features/study-partner/actions/study-partner");
}, 60_000);

afterAll(async () => { await pool?.end(); await server?.stop(); await db?.close(); });

beforeEach(async () => {
  mocks.whileReplying = async () => {};
  mocks.settle.mockReset().mockResolvedValue({});
  mocks.held.mockReset().mockResolvedValue({ run: (work: () => Promise<void>) => work(), settle: mocks.settle });
  await db.exec('TRUNCATE "User" CASCADE');
  for (const id of ["sam", "lee"]) {
    await prisma.user.create({ data: { id, authUserId: `${id}-auth`, email: `${id}@example.test`, onboardingCompleted: true } });
  }
});

type ChatInput = Partial<Prisma.ChatSessionUncheckedCreateInput> & { id: string };
const addChat = ({ id, ...rest }: ChatInput) => prisma.chatSession.create({ data: {
  id, title: id, userId: "sam", surface: "WIDGET", updatedAt: hoursAgo(25),
  messages: { create: [{ role: "USER", content: `${id} question` }] }, ...rest,
} });
const chats = async () => (await prisma.chatSession.findMany({ orderBy: { id: "asc" }, select: { id: true } })).map(({ id }) => id);

async function openWindow(documentId?: string) {
  const { GET } = await import("@/app/api/study-partner/widget/route");
  const response = await GET(new NextRequest(`http://localhost/api/study-partner/widget${documentId ? `?documentId=${documentId}` : ""}`));
  return { status: response.status, body: await response.json() };
}

async function send(body: object) {
  const { POST } = await import("@/app/api/study-partner/messages/route");
  const response = await POST(new NextRequest("http://localhost/api/study-partner/messages", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ message: "One more question", surface: "WIDGET", ...body }),
  }));
  return { status: response.status, text: await response.text() };
}

describe("opening the small window", () => {
  it("deletes every student's small-window chats past 24 hours, with their messages", async () => {
    await addChat({ id: "sam-old" });
    await addChat({ id: "lee-old", userId: "lee", updatedAt: hoursAgo(24 * 90) });
    await addChat({ id: "sam-recent", updatedAt: hoursAgo(23) });

    const { status, body } = await openWindow();

    expect(status).toBe(200);
    expect(body.sessionId).toBe("sam-recent");
    expect(await chats()).toEqual(["sam-recent"]);
    expect((await prisma.chatMessage.findMany({ select: { content: true } }))).toEqual([{ content: "sam-recent question" }]);
  });

  it("deletes more than 500 at one opening", async () => {
    await prisma.chatSession.createMany({ data: Array.from({ length: 1_203 }, (_, index) => ({
      id: `old-${index}`, title: "Old", userId: index % 2 ? "sam" : "lee", surface: "WIDGET" as const, updatedAt: hoursAgo(25 + index),
    })) });

    expect((await openWindow()).status).toBe(200);

    expect(await prisma.chatSession.count()).toBe(0);
  });

  it("cleans up at every opening, without waiting an hour", async () => {
    await addChat({ id: "first" });
    await openWindow();
    await addChat({ id: "second" });
    await openWindow();

    expect(await chats()).toEqual([]);
  });

  it("lets two students open it at the same moment", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    await prisma.chatSession.createMany({ data: Array.from({ length: 700 }, (_, index) => ({
      id: `old-${index}`, title: "Old", userId: "lee", surface: "WIDGET" as const, updatedAt: hoursAgo(25),
    })) });
    await addChat({ id: "recent", updatedAt: hoursAgo(1) });

    const opened = await Promise.all([openWindow(), openWindow()]);

    expect(opened.map(({ status, body }) => [status, body.sessionId])).toEqual([[200, "recent"], [200, "recent"]]);
    expect(await chats()).toEqual(["recent"]);
    expect(logged).not.toHaveBeenCalled();
  });

  it("never touches normal chats or project chats, however old", async () => {
    await prisma.researchProject.create({ data: { id: "p1", userId: "sam", title: "P", topic: "T", field: "F" } });
    await prisma.document.create({ data: { id: "doc", userId: "sam", title: "Sleep", content: "Sleep." } });
    await addChat({ id: "document", surface: "WORKSPACE", mode: "DOCUMENT", documentId: "doc", updatedAt: hoursAgo(9_000) });
    await addChat({ id: "normal", surface: "WORKSPACE", updatedAt: hoursAgo(9_000) });
    await addChat({ id: "project", surface: "WORKSPACE", mode: "RESEARCH", researchProjectId: "p1", updatedAt: hoursAgo(9_000) });
    await addChat({ id: "window" });

    await openWindow();

    expect(await chats()).toEqual(["document", "normal", "project"]);
    expect(await prisma.chatMessage.count()).toBe(3);
  });

  it("still opens when the cleanup fails, and logs why", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const failure = new Error("database busy");
    await addChat({ id: "old" });
    await addChat({ id: "recent", updatedAt: hoursAgo(1) });
    vi.spyOn(prisma.chatSession, "deleteMany").mockRejectedValueOnce(failure);

    const { status, body } = await openWindow();

    expect(status).toBe(200);
    expect(body.sessionId).toBe("recent");
    expect(body.messages).toHaveLength(1);
    expect(logged).toHaveBeenCalledWith(expect.any(String), failure);
    expect(await chats()).toEqual(["old", "recent"]);
  });
});

describe("a new message in an old small-window chat", () => {
  it("keeps the chat when the message lands just before the delete", async () => {
    await addChat({ id: "old" });
    await addChat({ id: "answered" });
    const remove = prisma.chatSession.deleteMany.bind(prisma.chatSession);
    vi.spyOn(prisma.chatSession, "deleteMany").mockImplementationOnce(((args: Prisma.ChatSessionDeleteManyArgs) =>
      prisma.chatSession.update({ where: { id: "answered" }, data: { title: "answered", messages: { create: { role: "USER", content: "New" } } } })
        .then(() => remove(args))) as never);

    await openWindow();

    expect(await chats()).toEqual(["answered"]);
    expect(await prisma.chatMessage.count()).toBe(2);
  });

  it("keeps the chat while its reply is being written, and saves the reply", async () => {
    await addChat({ id: "old" });
    await addChat({ id: "answered" });
    mocks.whileReplying = async () => { await openWindow(); };

    const { status, text } = await send({ sessionId: "answered" });

    expect(status).toBe(200);
    expect(text).toContain('"type":"done"');
    expect(text).not.toContain('"type":"error"');
    expect(await chats()).toEqual(["answered"]);
    expect((await prisma.chatMessage.findMany({ select: { content: true } })).map(({ content }) => content).sort())
      .toEqual(["One more question", "Sleep helps.", "answered question"]);
  });

  it("keeps it too when the chat is continued on the Study Partner page", async () => {
    await addChat({ id: "answered" });
    mocks.whileReplying = async () => { await openWindow(); };
    const { sendStudyPartnerMessageAction } = await import("@/src/features/study-partner/actions/study-partner");
    const form = new FormData();
    form.set("message", "One more question");
    form.set("sessionId", "answered");

    await sendStudyPartnerMessageAction({}, form);

    expect(await chats()).toEqual(["answered"]);
    expect(await prisma.chatMessage.count()).toBe(3);
  });

  it("asks no AI when the chat is deleted just as the message arrives", async () => {
    await addChat({ id: "old" });
    const find = prisma.chatSession.findFirst.bind(prisma.chatSession);
    vi.spyOn(prisma.chatSession, "findFirst").mockImplementationOnce(((args: Prisma.ChatSessionFindFirstArgs) =>
      find(args).then(async (found) => { await openWindow(); return found; })) as never);

    const { status, text } = await send({ sessionId: "old" });

    expect(status).toBe(404);
    expect(JSON.parse(text)).toEqual({ message: "Conversation not found." });
    expect(mocks.held).not.toHaveBeenCalled();
  });

  it("doesn't mark a normal chat as recent before its reply is saved", async () => {
    const then = hoursAgo(100);
    await addChat({ id: "normal", surface: "WORKSPACE", updatedAt: then });
    let during: Date | undefined;
    mocks.whileReplying = async () => {
      during = (await prisma.chatSession.findUniqueOrThrow({ where: { id: "normal" } })).updatedAt;
    };

    await send({ sessionId: "normal", surface: "WORKSPACE" });

    expect(during).toEqual(then);
  });
});

describe("a small-window chat past 24 hours that isn't deleted yet", () => {
  beforeEach(async () => {
    await prisma.document.create({ data: { id: "doc", userId: "sam", title: "Sleep", content: "Sleep." } });
  });
  const load = () => import("@/src/features/study-partner/server/sessions");

  it("isn't resumed by the small window", async () => {
    await addChat({ id: "old" });
    expect(await (await load()).getWidgetSessionForContext({ userId: "sam", documentId: null })).toBeNull();
  });

  it("isn't what a document page links to", async () => {
    await addChat({ id: "window", mode: "DOCUMENT", documentId: "doc" });
    const { getLatestDocumentChatSessionForCurrentUser: latest } = await load();
    expect(await latest("doc")).toBeNull();

    await addChat({ id: "normal", surface: "WORKSPACE", mode: "DOCUMENT", documentId: "doc", updatedAt: hoursAgo(500) });
    expect((await latest("doc"))?.id).toBe("normal");
  });

  it("doesn't open on the Study Partner page, where a normal old chat and a recent one do", async () => {
    await addChat({ id: "window" });
    await addChat({ id: "recent", updatedAt: hoursAgo(1) });
    await addChat({ id: "normal", surface: "WORKSPACE", updatedAt: hoursAgo(500) });
    const { listStudyPartnerSessionSnapshotsForCurrentUser: open } = await load();

    expect(await open("window")).toEqual([]);
    expect((await open("recent")).map(({ id }) => id)).toEqual(["recent"]);
    expect((await open("normal")).map(({ id }) => id)).toEqual(["normal"]);
  });
});

describe("widget message deletion", () => {
  it("ships the supporting global retention index", () => {
    const schema = readFileSync(join(process.cwd(), "prisma/schema.prisma"), "utf8");
    const migration = readFileSync(
      join(
        process.cwd(),
        "prisma/migrations/20260909140000_add_widget_retention_index/migration.sql",
      ),
      "utf8",
    );

    expect(schema).toContain("@@index([surface, updatedAt, id])");
    expect(migration).toContain(
      'ON "ChatSession"("surface", "updatedAt", "id")',
    );
  });

  it("cascades messages when retention deletes their session", () => {
    const schema = readFileSync(join(process.cwd(), "prisma/schema.prisma"), "utf8");
    const baseline = readFileSync(
      join(
        process.cwd(),
        "prisma/migrations/20260809000000_baseline/migration.sql",
      ),
      "utf8",
    );

    expect(schema).toMatch(
      /session\s+ChatSession\s+@relation\([^\n]*onDelete:\s*Cascade/,
    );
    expect(baseline).toMatch(
      /"ChatMessage_sessionId_fkey"[\s\S]*?ON DELETE CASCADE/,
    );
  });
});
