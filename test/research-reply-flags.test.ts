import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { ChatMessageRole } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findMessage: vi.fn(),
  findMessages: vi.fn(),
  upsert: vi.fn(),
  deleteMany: vi.fn(),
  checkRateLimit: vi.fn(),
  user: vi.fn(),
  readProject: vi.fn(),
}));

vi.mock("@/src/lib/db/client", () => ({
  prisma: {
    chatMessage: { findFirst: mocks.findMessage, findMany: mocks.findMessages },
    chatReplyFlag: { upsert: mocks.upsert, deleteMany: mocks.deleteMany },
  },
}));
vi.mock("@/src/server/guards/rate-limit", () => ({
  checkRateLimit: mocks.checkRateLimit,
  rateLimits: { researchFlag: { scope: "research-flag", limit: 30, windowMs: 3_600_000 } },
}));
vi.mock("@/src/server/auth/session", () => ({ requireOnboardedAppUser: mocks.user }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import {
  flagReplyAction,
  unflagReplyAction,
} from "@/src/features/research/actions/reply-flags";
import {
  ASK_AGAIN_INTENT,
  ASK_ALL_INTENT,
  MAX_FLAG_NOTE,
  REPLY_FLAG_LABELS,
  replyFlagNotice,
} from "@/src/features/research/domain/reply-flags";
import {
  continueResearchReply,
  readAskAgainQuestion,
  researchReplyFailure,
  storeAskAgainQuestion,
  storeResearchCard,
  storeResearchReply,
} from "@/src/features/research/domain/chat-reply";
import { WRITE_HANDOFF_REPLY } from "@/src/features/research/domain/write-handoff";
import { findRealQuestion, flagReply, unflagReply } from "@/src/features/research/server/reply-flags";

const reply = (over: Record<string, unknown> = {}) => ({
  id: "m2",
  sessionId: "c1",
  role: ChatMessageRole.ASSISTANT,
  content: "Sleep helps memory [@s1#f1] and more [@s2]. Bogus [@zzz].",
  provider: "GEMINI",
  model: "fixture",
  researchSourceIds: ["s1", "s2"],
  ...over,
});
const thread = (extra: { id: string; role: ChatMessageRole; content: string }[] = []) => [
  { id: "m1", role: ChatMessageRole.USER, content: "Does sleep help memory?" },
  { id: "m2", role: ChatMessageRole.ASSISTANT, content: "x" },
  ...extra,
];

beforeEach(() => {
  vi.resetAllMocks();
  mocks.checkRateLimit.mockResolvedValue({ ok: true });
  mocks.user.mockResolvedValue({ id: "owner" });
  mocks.findMessage.mockResolvedValue(reply());
  mocks.findMessages.mockResolvedValue(thread());
  mocks.upsert.mockResolvedValue({});
  mocks.deleteMany.mockResolvedValue({ count: 1 });
});

describe("flagReply", () => {
  it("saves the reason, note and a snapshot with only the cited source ids", async () => {
    await expect(flagReply("owner", { messageId: "m2", reason: "WRONG_PAPER", note: "wrong one" })).resolves.toEqual({ ok: true });
    const call = mocks.upsert.mock.calls[0][0];
    expect(call.where).toEqual({ messageId: "m2" });
    expect(call.create).toMatchObject({
      messageId: "m2", userId: "owner", reason: "WRONG_PAPER", note: "wrong one",
      question: "Does sleep help memory?", sourceIds: ["s1", "s2"], provider: "GEMINI", model: "fixture",
    });
    expect(call.create.replyText).toContain("Sleep helps memory");
  });

  it("scopes the lookup to the user's own research workspace chats", async () => {
    await flagReply("owner", { messageId: "m2", reason: "OTHER" });
    const where = mocks.findMessage.mock.calls[0][0].where;
    expect(where).toMatchObject({ id: "m2", role: "ASSISTANT", session: { userId: "owner", mode: "RESEARCH", surface: "WORKSPACE", researchProject: { userId: "owner" } } });
  });

  it("replaces the reason and note when flagged again", async () => {
    await flagReply("owner", { messageId: "m2", reason: "UNCLEAR", note: "n" });
    const call = mocks.upsert.mock.calls[0][0];
    expect(call.update).toMatchObject({ reason: "UNCLEAR", note: "n" });
  });

  it("stores no note when it is blank", async () => {
    await flagReply("owner", { messageId: "m2", reason: "OTHER", note: "   " });
    expect(mocks.upsert.mock.calls[0][0].create.note).toBeNull();
  });

  it("refuses a note over 500 characters and writes nothing", async () => {
    const result = await flagReply("owner", { messageId: "m2", reason: "OTHER", note: "x".repeat(MAX_FLAG_NOTE + 1) });
    expect(result.ok).toBe(false);
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it("refuses cards, user messages and the no-sources reply", async () => {
    const card = storeResearchCard({ kind: "no-sources", suggestQuery: "sleep" });
    // A user message never comes back: the lookup itself asks for role ASSISTANT.
    for (const row of [reply({ content: card }), reply({ content: card, provider: null }), null]) {
      mocks.findMessage.mockResolvedValue(row);
      expect((await flagReply("owner", { messageId: "m2", reason: "OTHER" })).ok).toBe(false);
    }
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it("refuses a stored fixed reply that no model wrote (provider null)", async () => {
    mocks.findMessage.mockResolvedValue(reply({ content: WRITE_HANDOFF_REPLY, provider: null, model: null }));
    expect((await flagReply("owner", { messageId: "m2", reason: "OTHER" })).ok).toBe(false);
    mocks.findMessage.mockResolvedValue(reply({ content: researchReplyFailure, provider: null }));
    expect((await flagReply("owner", { messageId: "m2", reason: "OTHER" })).ok).toBe(false);
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it("can flag an interrupted reply and stores its text without the marker", async () => {
    mocks.findMessage.mockResolvedValue(reply({ content: storeResearchReply("Half an answer.", true) }));
    await expect(flagReply("owner", { messageId: "m2", reason: "UNCLEAR" })).resolves.toEqual({ ok: true });
    expect(mocks.upsert.mock.calls[0][0].create.replyText).toBe("Half an answer.");
  });

  it("refuses another user's message and writes nothing", async () => {
    mocks.findMessage.mockResolvedValue(null);
    expect((await flagReply("intruder", { messageId: "m2", reason: "OTHER" })).ok).toBe(false);
    expect(mocks.findMessage.mock.calls[0][0].where.session.userId).toBe("intruder");
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it("caps the snapshot: question 2,000, reply 8,000", async () => {
    mocks.findMessages.mockResolvedValue([{ id: "m1", role: ChatMessageRole.USER, content: "q".repeat(5000) }, { id: "m2", role: ChatMessageRole.ASSISTANT, content: "x" }]);
    mocks.findMessage.mockResolvedValue(reply({ content: "a".repeat(20000) }));
    await flagReply("owner", { messageId: "m2", reason: "OTHER" });
    const created = mocks.upsert.mock.calls[0][0].create;
    expect(created.question).toHaveLength(2000);
    expect(created.replyText).toHaveLength(8000);
  });

  it("snapshots an empty question when no real question exists", async () => {
    mocks.findMessages.mockResolvedValue([{ id: "m2", role: ChatMessageRole.ASSISTANT, content: "x" }]);
    await flagReply("owner", { messageId: "m2", reason: "OTHER" });
    expect(mocks.upsert.mock.calls[0][0].create.question).toBe("");
  });
});

describe("unflagReply", () => {
  it("removes the user's flag", async () => {
    await expect(unflagReply("owner", "m2")).resolves.toBe(true);
    expect(mocks.deleteMany).toHaveBeenCalledWith({ where: { messageId: "m2", userId: "owner" } });
  });

  it("reports false when another user's flag matched nothing", async () => {
    mocks.deleteMany.mockResolvedValue({ count: 0 });
    await expect(unflagReply("intruder", "m2")).resolves.toBe(false);
  });
});

describe("findRealQuestion", () => {
  const m = (id: string, role: ChatMessageRole, content: string) => ({ id, role, content });
  it("skips a continue turn and finds the question before it", () => {
    const messages = [
      m("u1", "USER", "Real question"), m("a1", "ASSISTANT", "part"),
      m("u2", "USER", continueResearchReply), m("a2", "ASSISTANT", "rest"),
    ];
    expect(findRealQuestion(messages, "a2")).toEqual({ id: "u1", content: "Real question" });
  });
  it("strips the ask-again marker and returns the question text", () => {
    const messages = [m("u1", "USER", storeAskAgainQuestion("Re-asked", "NO_SOURCE")), m("a1", "ASSISTANT", "x")];
    expect(findRealQuestion(messages, "a1")).toEqual({ id: "u1", content: "Re-asked" });
  });
  it("is null when there is no real question, or the reply is unknown", () => {
    expect(findRealQuestion([m("u1", "USER", continueResearchReply), m("a1", "ASSISTANT", "x")], "a1")).toBeNull();
    expect(findRealQuestion([m("a1", "ASSISTANT", "x")], "nope")).toBeNull();
  });
});

describe("ask-again marker", () => {
  it("round-trips the question and reason", () => {
    expect(readAskAgainQuestion(storeAskAgainQuestion("Why?", "WRONG_PAPER"))).toEqual({ text: "Why?", reason: "WRONG_PAPER" });
  });
  it("ignores plain text and unknown reasons", () => {
    expect(readAskAgainQuestion("Why?")).toBeNull();
    expect(readAskAgainQuestion("\u001eresearch-chat:ask-again:NOPE\nWhy?")).toBeNull();
  });
});

describe("history notice and labels", () => {
  it("uses the exact labels and notice", () => {
    expect(REPLY_FLAG_LABELS).toEqual({
      NOT_WHAT_PAPER_SAYS: "Not what the paper says",
      NO_SOURCE: "No source for this claim",
      WRONG_PAPER: "Wrong paper cited",
      UNCLEAR: "Unclear or off-topic",
      OTHER: "Something else",
    });
    expect(replyFlagNotice("WRONG_PAPER")).toBe("[An earlier answer here was flagged by the student (Wrong paper cited) and should not be relied on.]");
  });
});

describe("actions", () => {
  const form = (fields: Record<string, string>) => {
    const data = new FormData();
    for (const [key, value] of Object.entries(fields)) data.set(key, value);
    return data;
  };

  it("flag action saves and reports saved", async () => {
    await expect(flagReplyAction({}, form({ messageId: "m2", reason: "OTHER", note: "hi" }))).resolves.toEqual({ saved: true });
    expect(mocks.upsert).toHaveBeenCalledOnce();
  });
  it("flag action rejects an unknown reason without writing", async () => {
    const result = await flagReplyAction({}, form({ messageId: "m2", reason: "BOGUS" }));
    expect(result.message).toBeTruthy();
    expect(mocks.upsert).not.toHaveBeenCalled();
  });
  it("flag and unflag are rate limited with the researchFlag rule", async () => {
    mocks.checkRateLimit.mockResolvedValue({ ok: false });
    expect((await flagReplyAction({}, form({ messageId: "m2", reason: "OTHER" }))).message).toBeTruthy();
    expect((await unflagReplyAction({}, form({ messageId: "m2" }))).message).toBeTruthy();
    expect(mocks.checkRateLimit.mock.calls[0]).toEqual([expect.objectContaining({ scope: "research-flag" }), "owner"]);
    expect(mocks.upsert).not.toHaveBeenCalled();
    expect(mocks.deleteMany).not.toHaveBeenCalled();
  });
  it("unflag action removes", async () => {
    await expect(unflagReplyAction({}, form({ messageId: "m2" }))).resolves.toEqual({ saved: true });
  });
  it("the real rate limit table has the researchFlag rule", () => {
    const source = readFileSync(join(process.cwd(), "src/server/guards/rate-limit.ts"), "utf8");
    expect(source).toContain('researchFlag: { scope: "research-flag", limit: 30, windowMs: 60 * 60_000 }');
  });
});

describe("the migration cascades", () => {
  const dir = join(process.cwd(), "prisma/migrations");
  const name = readdirSync(dir).find((n) => n.endsWith("_chat_reply_flags"));
  let db: PGlite;

  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`
      CREATE TYPE "AiProvider" AS ENUM ('GEMINI', 'GROQ', 'OPENROUTER');
      CREATE TABLE "User" ("id" TEXT PRIMARY KEY);
      CREATE TABLE "ChatSession" ("id" TEXT PRIMARY KEY, "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE);
      CREATE TABLE "ChatMessage" ("id" TEXT PRIMARY KEY, "sessionId" TEXT NOT NULL REFERENCES "ChatSession"("id") ON DELETE CASCADE);
    `);
    await db.exec(readFileSync(join(dir, name!, "migration.sql"), "utf8"));
  }, 60_000);
  afterAll(async () => { await db?.close(); });
  beforeEach(async () => {
    await db.exec(`
      DELETE FROM "ChatReplyFlag"; DELETE FROM "ChatMessage"; DELETE FROM "ChatSession"; DELETE FROM "User";
      INSERT INTO "User"("id") VALUES ('u1');
      INSERT INTO "ChatSession"("id","userId") VALUES ('c1','u1'), ('c2','u1');
      INSERT INTO "ChatMessage"("id","sessionId") VALUES ('m1','c1'), ('m2','c2');
      INSERT INTO "ChatReplyFlag"("id","messageId","userId","reason","question","replyText","sourceIds","updatedAt")
      VALUES ('f1','m1','u1','OTHER','q','r',ARRAY[]::TEXT[],NOW()), ('f2','m2','u1','OTHER','q','r',ARRAY[]::TEXT[],NOW());
    `);
  });

  it("exists", () => expect(name).toBeDefined());
  it("deleting the chat session deletes its flags only", async () => {
    await db.exec(`DELETE FROM "ChatSession" WHERE "id"='c1'`);
    const rows = await db.query<{ id: string }>(`SELECT "id" FROM "ChatReplyFlag"`);
    expect(rows.rows).toEqual([{ id: "f2" }]);
  });
  it("deleting the user deletes their flags", async () => {
    await db.exec(`DELETE FROM "User" WHERE "id"='u1'`);
    const rows = await db.query(`SELECT 1 FROM "ChatReplyFlag"`);
    expect(rows.rows).toEqual([]);
  });
});

describe("ask-again marker for Ask again using all", () => {
  it("round-trips ALL, and keeps the flag reasons as they were stored", () => {
    expect(readAskAgainQuestion(storeAskAgainQuestion("Why?", "ALL"))).toEqual({ text: "Why?", reason: "ALL" });
    expect(storeAskAgainQuestion("Why?", "NO_SOURCE")).toBe("\u001eresearch-chat:ask-again:NO_SOURCE\nWhy?");
    expect(storeAskAgainQuestion("Why?", "ALL")).toBe("\u001eresearch-chat:ask-again:ALL\nWhy?");
  });

  it("exports the ask-all intent next to ask-again", () => {
    expect(ASK_ALL_INTENT).toBe("ask-all");
    expect(ASK_AGAIN_INTENT).toBe("ask-again");
  });
});
