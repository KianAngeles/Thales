import { ChatSessionMode, ChatSessionSurface } from "@prisma/client";
import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
  findFirst: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  createMessage: vi.fn(),
  buildContext: vi.fn(),
  beginTurn: vi.fn(),
  readProject: vi.fn(),
  revalidatePath: vi.fn(),
  streamReply: vi.fn(),
  findFlags: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/src/lib/db/client", () => ({
  prisma: {
    chatSession: { findMany: mocks.findMany, findFirst: mocks.findFirst, create: mocks.create, update: mocks.update },
    researchSection: { findMany: async () => [] },
    chatMessage: { create: mocks.createMessage },
    chatReplyFlag: { findMany: mocks.findFlags },
  },
}));
vi.mock("@/src/server/guards/require-api-user", () => ({
  requireApiUser: async () => ({
    ok: true,
    appUser: { id: "owner", timeZone: "UTC" },
    finalizeResponse: (response: Response) => response,
  }),
}));
vi.mock("@/src/server/guards/rate-limit", () => ({
  checkRateLimit: async () => ({ ok: true }),
  rateLimits: { chat: {} },
  retryAfterSeconds: vi.fn(),
}));
vi.mock("@/src/features/research/server/projects", () => ({
  readOwnedProject: mocks.readProject,
}));
vi.mock("@/src/features/research/server/research-chat", () => ({
  buildResearchChatContext: mocks.buildContext,
}));
vi.mock("@/src/features/study-partner/server/chain", () => ({
  isAnyChatProviderConfigured: () => true,
  streamStudyPartnerReply: mocks.streamReply,
}));
vi.mock("@/src/features/settings/server/read", () => ({ readPreferences: async () => ({}) }));
vi.mock("@/src/features/usage/domain/estimates", () => ({ estimateChatTurn: vi.fn() }));
vi.mock("@/src/features/usage/server/meter", () => ({ beginMeteredTurn: mocks.beginTurn, isUsageLimitError: vi.fn() }));

import { POST } from "@/app/api/research/messages/route";
import { listProjectResearchChats, listRecentResearchChats, readProjectResearchChat } from "@/src/features/research/server/chats";
import { WRITE_HANDOFF_INTENT, WRITE_HANDOFF_REPLY } from "@/src/features/research/domain/write-handoff";
import { continueResearchReply, readResearchReply, researchReplyFailure, storeAskAgainQuestion } from "@/src/features/research/domain/chat-reply";

const project = "project-one";
const allSent = { availableCount: 1, selection: { ids: ["source-1"], mode: "all", reason: "small-project" }, notSent: [] };
const ownScope = {
  userId: "owner",
  researchProjectId: project,
  researchProject: { userId: "owner" },
  mode: ChatSessionMode.RESEARCH,
  surface: ChatSessionSurface.WORKSPACE,
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "info").mockImplementation(() => {});
  mocks.findFlags.mockResolvedValue([]);
  mocks.createMessage.mockResolvedValue({ id: "reply-1" });
  mocks.streamReply.mockImplementation(async function* () { yield { type: "chunk", text: "Saved reply" }; });
  mocks.readProject.mockResolvedValue({ id: project, title: "Project title" });
  mocks.buildContext.mockResolvedValue({ ...allSent, document: { notes: "", extractedText: "" }, sourceCount: 1, sourceIds: ["source-1"] });
  mocks.beginTurn.mockResolvedValue({
    run: (work: () => Promise<void>) => work(),
    settle: async () => ({}),
  });
});

function post(sessionId: string | null, message = "Can I compare these methods?", intent?: string) {
  return POST(new NextRequest("http://localhost/api/research/messages", {
    method: "POST",
    body: JSON.stringify({ projectId: project, sessionId, message, intent }),
  }));
}

it("keeps the complete part of an interrupted reply and uses it as history on Continue", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const question = "How do I structure a literature review?";
  const partial = "- Group studies by theme. [S1]";
  mocks.create.mockResolvedValue({ id: "saved-chat", title: question, updatedAt: new Date() });
  mocks.streamReply.mockImplementationOnce(async function* () {
    yield { type: "meta", provider: "GEMINI", model: "fixture" };
    yield { type: "chunk", text: partial + "\n-" };
    throw new DOMException("The operation timed out.", "TimeoutError");
  });

  try {
    const result = (await (await post(null, question)).text()).trim().split("\n").map((line) => JSON.parse(line));
    expect(result).toContainEqual({ type: "interrupted", text: partial, messageId: "reply-1", canAskAgain: true, givenCount: 1, availableCount: 1 });
    expect(result.some((event) => event.type === "error")).toBe(false);
    const stored = mocks.createMessage.mock.calls[0][0].data;
    expect(readResearchReply(stored.content)).toEqual({ text: partial, interrupted: true });
    expect(stored.researchSourceIds).toEqual(["source-1"]);
    expect(mocks.create.mock.calls[0][0].data.messages).toEqual({ create: { role: "USER", content: question } });
    mocks.findFirst.mockResolvedValue({
      id: "saved-chat", title: question, messages: [
        { ...stored, id: "a1" },
        { id: "u1", role: "USER", content: question },
      ],
    });
    await expect(readProjectResearchChat("owner", project, "saved-chat")).resolves.toMatchObject({
      turns: expect.arrayContaining([{ role: "assistant", text: partial, interrupted: true, messageId: "a1", canAskAgain: false, provider: "GEMINI", model: "fixture", sourceIds: ["source-1"], givenCount: 1 }]),
    });
    mocks.update.mockResolvedValue({ id: "saved-chat" });
    const followingReply = await post("saved-chat", continueResearchReply);
    expect(await followingReply.text()).toContain("Saved reply");
    expect(mocks.update.mock.calls[0][0].data.messages).toEqual({
      create: { role: "USER", content: continueResearchReply },
    });
    expect(mocks.streamReply.mock.calls[1][0]).toMatchObject({ checkCompletion: true, grounding: "strict", history: [
      { role: "USER", content: question },
      { role: "ASSISTANT", content: partial },
    ] });
  } finally {
    log.mockRestore();
  }
});

it("returns the flag, message id and whether a real question exists per assistant turn", async () => {
  mocks.findFirst.mockResolvedValue({
    id: "chat", title: "t", messages: [
      { id: "u1", role: "USER", content: "Real question" },
      { id: "a1", role: "ASSISTANT", content: "Answer", provider: "GEMINI", model: "m", researchSourceIds: [] },
      { id: "u2", role: "USER", content: continueResearchReply },
      { id: "a2", role: "ASSISTANT", content: "More", provider: "GEMINI", model: "m", researchSourceIds: [] },
      { id: "a3", role: "ASSISTANT", content: "Orphan", provider: null, model: null, researchSourceIds: [] },
    ],
  });
  mocks.findFlags.mockResolvedValue([{ messageId: "a2", reason: "WRONG_PAPER", note: "n" }]);
  const { turns } = (await readProjectResearchChat("owner", project, "chat"))!;
  expect(mocks.findFlags).toHaveBeenCalledOnce();
  expect(turns[1]).toMatchObject({ role: "assistant", messageId: "a1", canAskAgain: true });
  expect(turns[1].flag).toBeUndefined();
  expect(turns[3]).toMatchObject({ messageId: "a2", canAskAgain: true, flag: { reason: "WRONG_PAPER", note: "n" } });
  expect(turns[0].messageId).toBeUndefined();
});

it("offers no ask again when a reply has no real question", async () => {
  mocks.findFirst.mockResolvedValue({
    id: "chat", title: "t", messages: [
      { id: "u1", role: "USER", content: continueResearchReply },
      { id: "a1", role: "ASSISTANT", content: "Answer", provider: "GEMINI", model: "m", researchSourceIds: [] },
    ],
  });
  const { turns } = (await readProjectResearchChat("owner", project, "chat"))!;
  expect(turns[1]).toMatchObject({ messageId: "a1", canAskAgain: false });
});

it("falls back to asking again if the reply stopped before a complete point", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.create.mockResolvedValue({ id: "saved-chat", title: "Papers", updatedAt: new Date() });
  mocks.streamReply.mockImplementationOnce(async function* () {
    yield { type: "chunk", text: "- Start by comparing the" };
    throw new Error("Stream closed");
  });
  try {
    const result = (await (await post(null)).text()).trim().split("\n").map((line) => JSON.parse(line));
    expect(result).toContainEqual({ type: "error", message: researchReplyFailure, clearReply: true });
    expect(mocks.create).toHaveBeenCalledOnce();
    expect(mocks.createMessage).not.toHaveBeenCalled();
  } finally {
    log.mockRestore();
  }
});

it("persists a whole-paper landing handoff without building AI context or metering", async () => {
  const updatedAt = new Date("2026-01-02");
  const message = "Draft the whole paper";
  mocks.create.mockResolvedValue({ id: "write-chat", title: message, updatedAt });
  const response = await post(null, message, WRITE_HANDOFF_INTENT);
  expect(response.status).toBe(200);
  expect((await response.text()).trim().split("\n").map((line) => JSON.parse(line))).toEqual([
    { type: "session", sessionId: "write-chat", title: message, updatedAt: updatedAt.toISOString(), messageCount: 2 },
    { type: "chunk", text: WRITE_HANDOFF_REPLY },
    { type: "saved" },
  ]);
  const data = mocks.create.mock.calls[0][0].data;
  expect(data).toMatchObject({
    userId: "owner", researchProjectId: project, mode: "RESEARCH", surface: "WORKSPACE",
    messages: { create: [{ role: "USER", content: message }, { role: "ASSISTANT", content: WRITE_HANDOFF_REPLY }] },
  });
  const [asked, answered] = data.messages.create;
  expect(asked.createdAt.getTime()).toBeLessThan(answered.createdAt.getTime());
  expect(mocks.readProject).toHaveBeenCalledExactlyOnceWith("owner", project);
  expect(mocks.buildContext).not.toHaveBeenCalled();
  expect(mocks.beginTurn).not.toHaveBeenCalled();
});

it("refuses explicit landing handoffs for advice questions and existing chats", async () => {
  expect((await post(null, "How do I write my paper?", WRITE_HANDOFF_INTENT)).status).toBe(400);
  expect((await post("other-chat", "Write my paper", WRITE_HANDOFF_INTENT)).status).toBe(400);
  expect(mocks.create).not.toHaveBeenCalled();
  expect(mocks.beginTurn).not.toHaveBeenCalled();
});

it("still meters and streams an ordinary chat request to draft a paper", async () => {
  mocks.create.mockResolvedValue({ id: "new-chat", title: "Finish my essay", updatedAt: new Date() });
  const response = await post(null, "Finish my essay");
  expect(response.status).toBe(200);
  expect(await response.text()).toContain("Saved reply");
  expect(mocks.buildContext).toHaveBeenCalledOnce();
  expect(mocks.beginTurn).toHaveBeenCalledOnce();
  expect(mocks.createMessage).toHaveBeenCalledWith({
    data: expect.objectContaining({ sessionId: "new-chat", role: "ASSISTANT", content: "Saved reply" }),
  });
});

it("lists only owned project chats newest first and selects the message count", async () => {
  const rows = [{ id: "newest", title: "Methods", updatedAt: new Date(), _count: { messages: 4 } }];
  mocks.findMany.mockResolvedValue(rows);

  await expect(listProjectResearchChats("owner", project)).resolves.toEqual([
    { id: "newest", title: "Methods", updatedAt: rows[0].updatedAt, messageCount: 4 },
  ]);
  expect(mocks.findMany).toHaveBeenCalledExactlyOnceWith({
    where: ownScope,
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    select: { id: true, title: true, updatedAt: true, _count: { select: { messages: true } } },
  });
});

it("uses current titles for the landing page's recent owned Research chats", async () => {
  mocks.findMany.mockResolvedValue([]);
  await listRecentResearchChats("owner");
  expect(mocks.findMany).toHaveBeenCalledExactlyOnceWith({
    where: {
      userId: "owner",
      mode: ChatSessionMode.RESEARCH,
      surface: ChatSessionSurface.WORKSPACE,
      researchProject: { userId: "owner", archivedAt: null },
    },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: 3,
    select: { id: true, title: true, updatedAt: true, researchProject: { select: { id: true, title: true } } },
  });
});

it.each([
  ["another user's thread", { userId: "someone-else", researchProjectId: project }],
  ["another project's thread", { userId: "owner", researchProjectId: "project-two" }],
])("rejects %s on both the read and post paths", async (_name, thread) => {
  mocks.findFirst.mockImplementation(async ({ where }) =>
    where.userId === thread.userId && where.researchProjectId === thread.researchProjectId
      ? { id: "other-chat", messages: [] }
      : null,
  );

  await expect(readProjectResearchChat("owner", project, "other-chat")).resolves.toBeNull();
  const response = await post("other-chat");
  expect(response.status).toBe(404);
  await expect(response.json()).resolves.toEqual({ message: "Conversation not found." });
  for (const [query] of mocks.findFirst.mock.calls) {
    expect(query.where).toEqual({ ...ownScope, id: "other-chat" });
  }
  expect(mocks.buildContext).not.toHaveBeenCalled();
  expect(mocks.beginTurn).not.toHaveBeenCalled();
  expect(mocks.create).not.toHaveBeenCalled();
});

it("loads saved messages and continues the same session ID", async () => {
  mocks.findFirst.mockResolvedValue({
    id: "resume-here",
    title: "Methods",
    messages: [
      { role: "USER", content: "First question", provider: null, model: null },
      { role: "ASSISTANT", content: "Saved answer [S1]", provider: null, model: null, researchSourceIds: ["source-1"] },
    ],
  });
  mocks.update.mockResolvedValue({ id: "resume-here" });

  await expect(readProjectResearchChat("owner", project, "resume-here")).resolves.toMatchObject({
    id: "resume-here", title: "Methods", turns: [
      { role: "user", text: "First question" },
      { role: "assistant", text: "Saved answer [S1]", sourceIds: ["source-1"] },
    ],
  });
  expect(mocks.findFirst.mock.calls[0][0].select.messages).toMatchObject({
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const response = await post("resume-here");
  expect(response.status).toBe(200);
  expect(await response.text()).toContain('"sessionId":"resume-here"');
  expect(mocks.update).toHaveBeenCalledExactlyOnceWith({
    where: { ...ownScope, id: "resume-here" },
    data: {
      updatedAt: expect.any(Date),
      messages: { create: { role: "USER", content: "Can I compare these methods?" } },
    },
    select: { id: true, title: true, updatedAt: true },
  });
  expect(mocks.createMessage).toHaveBeenCalledWith({
    data: expect.objectContaining({ sessionId: "resume-here", role: "ASSISTANT", researchSourceIds: ["source-1"] }),
  });
  expect(mocks.create).not.toHaveBeenCalled();
});

it("creates a fresh workspace thread titled from its first message", async () => {
  const updatedAt = new Date("2026-01-02");
  mocks.create.mockResolvedValue({ id: "new-chat", title: "Compare methods", updatedAt });

  const response = await post(null, "  Compare    methods  ");
  expect(response.status).toBe(200);
  const [session] = (await response.text()).trim().split("\n").map((line) => JSON.parse(line));
  expect(session).toEqual({
    type: "session", sessionId: "new-chat", title: "Compare methods",
    updatedAt: updatedAt.toISOString(), sourceIds: ["source-1"], findingIdsBySource: {},
  });
  expect(mocks.create).toHaveBeenCalledExactlyOnceWith({
    data: {
      userId: "owner",
      researchProjectId: project,
      mode: "RESEARCH",
      surface: "WORKSPACE",
      title: "Compare methods",
      messages: { create: { role: "USER", content: "Compare    methods" } },
    },
    select: { id: true, title: true, updatedAt: true },
  });
  expect(mocks.update).not.toHaveBeenCalled();
});

it("stores [S1.2] as a stable reference and sends the stored text on saved", async () => {
  mocks.create.mockResolvedValue({ id: "saved-chat", title: "Papers", updatedAt: new Date() });
  mocks.buildContext.mockResolvedValue({
    ...allSent, document: { notes: "", extractedText: "" }, sourceCount: 1, sourceIds: ["source-1"], findingIdsBySource: { "source-1": ["f1", "f2"] },
  });
  mocks.streamReply.mockImplementationOnce(async function* () {
    yield { type: "chunk", text: "Workload matters [S1.2][S1]." };
  });
  const result = (await (await post(null)).text()).trim().split("\n").map((line) => JSON.parse(line));
  const stored = "Workload matters [@source-1#f2][S1].";
  expect(result).toContainEqual({ type: "saved", text: stored, messageId: "reply-1", canAskAgain: true, givenCount: 1, availableCount: 1 });
  expect(readResearchReply(mocks.createMessage.mock.calls[0][0].data.content)).toEqual({ text: stored });
});

it("sends the pack's finding numbers with the session, so a streamed [S1.2] resolves as the save will", async () => {
  mocks.create.mockResolvedValue({ id: "saved-chat", title: "Papers", updatedAt: new Date() });
  mocks.buildContext.mockResolvedValue({
    ...allSent, document: { notes: "", extractedText: "" }, sourceCount: 1, sourceIds: ["source-1"], findingIdsBySource: { "source-1": ["f1", "f2"] },
  });
  const [session] = (await (await post(null)).text()).trim().split("\n").map((line) => JSON.parse(line));
  expect(session).toMatchObject({
    type: "session", sourceIds: ["source-1"], findingIdsBySource: { "source-1": ["f1", "f2"] },
  });
});

it("rewrites an interrupted reply the same way", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.create.mockResolvedValue({ id: "saved-chat", title: "Papers", updatedAt: new Date() });
  mocks.buildContext.mockResolvedValue({
    ...allSent, document: { notes: "", extractedText: "" }, sourceCount: 1, sourceIds: ["source-1"], findingIdsBySource: { "source-1": ["f1", "f2"] },
  });
  mocks.streamReply.mockImplementationOnce(async function* () {
    yield { type: "chunk", text: "- Group by theme [S1.1].\n-" };
    throw new Error("Stream closed");
  });
  try {
    const result = (await (await post(null)).text()).trim().split("\n").map((line) => JSON.parse(line));
    const stored = "- Group by theme [@source-1#f1].";
    expect(result).toContainEqual({ type: "interrupted", text: stored, messageId: "reply-1", canAskAgain: true, givenCount: 1, availableCount: 1 });
    expect(readResearchReply(mocks.createMessage.mock.calls[0][0].data.content)).toEqual({ text: stored, interrupted: true });
  } finally {
    log.mockRestore();
  }
});

it("sends saved replies back to the model in this pack's labels, never source ids", async () => {
  mocks.buildContext.mockResolvedValue({
    ...allSent, document: { notes: "", extractedText: "" }, sourceCount: 1, sourceIds: ["source-1"], findingIdsBySource: { "source-1": ["f1", "f2"] },
  });
  mocks.findFirst.mockResolvedValue({
    id: "saved-chat", messages: [
      { role: "ASSISTANT", content: "Workload matters [@source-1#f2]. Gone [@removed#f1][@source-1#old]." },
      { role: "USER", content: "Compare" },
    ],
  });
  mocks.update.mockResolvedValue({ id: "saved-chat", title: "Papers", updatedAt: new Date() });
  await (await post("saved-chat")).text();
  expect(mocks.streamReply.mock.calls[0][0].history).toEqual([
    { role: "USER", content: "Compare" },
    { role: "ASSISTANT", content: "Workload matters [S1.2]. Gone [S1]." },
  ]);
});

it("shows an ask-again question as its text, marked askedAgain", async () => {
  mocks.findFirst.mockResolvedValue({
    id: "chat", title: "t", messages: [
      { id: "u1", role: "USER", content: storeAskAgainQuestion("Why sleep?", "NO_SOURCE") },
      { id: "u2", role: "USER", content: "Plain" },
    ],
  });
  const { turns } = (await readProjectResearchChat("owner", project, "chat"))!;
  expect(turns[0]).toMatchObject({ role: "user", text: "Why sleep?", askedAgain: true });
  expect(turns[1].askedAgain).toBeUndefined();
});

it("gives a model reply its givenCount: the papers it was given; none on cards, fixed or user turns", async () => {
  mocks.findFirst.mockResolvedValue({
    id: "chat", title: "t", messages: [
      { id: "u1", role: "USER", content: "Narrow?" },
      { id: "a1", role: "ASSISTANT", content: "Answer [S1].", researchSourceIds: ["s1", "s2", "s3"] },
      { id: "u2", role: "USER", content: storeAskAgainQuestion("Narrow?", "ALL") },
      { id: "a2", role: "ASSISTANT", content: WRITE_HANDOFF_REPLY, researchSourceIds: [] },
    ],
  });
  const { turns } = (await readProjectResearchChat("owner", project, "chat"))!;
  expect(turns[1]).toMatchObject({ messageId: "a1", givenCount: 3, sourceIds: ["s1", "s2", "s3"] });
  expect(turns[0].givenCount).toBeUndefined();
  expect(turns[2]).toMatchObject({ text: "Narrow?", askedAgain: true });
  expect(turns[3].givenCount).toBeUndefined();
});

it("stores a label split across two stream chunks as the finding it names", async () => {
  mocks.buildContext.mockResolvedValue({ ...allSent, document: { notes: "", extractedText: "" }, sourceCount: 1, sourceIds: ["source-1"], findingIdsBySource: { "source-1": ["f1", "f2"] } });
  mocks.create.mockResolvedValue({ id: "saved-chat", title: "Papers", updatedAt: new Date() });
  mocks.streamReply.mockImplementationOnce(async function* () {
    yield { type: "chunk", text: "Sleep fell [\u200bS1." };
    yield { type: "chunk", text: "F2]." };
  });
  await (await post(null)).text();
  expect(mocks.createMessage.mock.calls[0][0].data.content).toBe("Sleep fell [@source-1#f2].");
});
