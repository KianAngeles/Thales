import { NextRequest } from "next/server";
import { ResearchSourceAccess, ResearchSourceState } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The messages and quote routes with the real context builder and the real
// estimate: only storage, auth and the model are faked, so what is asserted is
// the pack the model would read and the price the student would pay.

const mocks = vi.hoisted(() => ({
  findSources: vi.fn(),
  findSession: vi.fn(),
  updateSession: vi.fn(),
  createSession: vi.fn(),
  createMessage: vi.fn(),
  findMessages: vi.fn(),
  findFlag: vi.fn(),
  findFlags: vi.fn(),
  readProject: vi.fn(),
  streamReply: vi.fn(),
  beginTurn: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/src/lib/db/client", () => ({
  prisma: {
    researchSource: { findMany: mocks.findSources },
    chatSession: { findFirst: mocks.findSession, update: mocks.updateSession, create: mocks.createSession },
    chatMessage: { create: mocks.createMessage, findMany: mocks.findMessages },
    chatReplyFlag: { findFirst: mocks.findFlag, findMany: mocks.findFlags },
  },
}));
vi.mock("@/src/server/guards/require-api-user", () => ({
  requireApiUser: async () => ({
    ok: true,
    appUser: { id: "owner", timeZone: "UTC", displayName: null },
    finalizeResponse: (response: Response) => response,
  }),
}));
vi.mock("@/src/server/guards/rate-limit", () => ({
  checkRateLimit: async () => ({ ok: true }),
  rateLimits: { chat: {} },
  retryAfterSeconds: vi.fn(),
}));
vi.mock("@/src/features/research/server/projects", () => ({ readOwnedProject: mocks.readProject }));
vi.mock("@/src/features/study-partner/server/chain", () => ({
  isAnyChatProviderConfigured: () => true,
  streamStudyPartnerReply: mocks.streamReply,
}));
vi.mock("@/src/features/settings/server/read", () => ({ readPreferences: async () => ({}) }));
vi.mock("@/src/features/usage/server/meter", () => ({ beginMeteredTurn: mocks.beginTurn, isUsageLimitError: vi.fn() }));

import { POST } from "@/app/api/research/messages/route";
import { POST as QUOTE } from "@/app/api/research/messages/quote/route";
import { buildResearchChatContext, NOT_SENT_HEADER } from "@/src/features/research/server/research-chat";
import { continueResearchReply, readAskAgainQuestion, storeAskAgainQuestion, storeResearchReply } from "@/src/features/research/domain/chat-reply";
import { estimateChatTurn } from "@/src/features/usage/domain/estimates";

const TOPICS = [
  "sleep duration", "teacher workload", "screen time", "school lunches", "class size", "peer tutoring",
  "homework load", "reading habits", "campus noise", "bullying rates", "library hours", "exam anxiety",
];

function row(i: number) {
  return {
    id: `s${i}`,
    title: `Study of ${TOPICS[i]} number ${i}`,
    authors: [{ family: `Author${i}`, given: "A" }],
    year: 2010 + i,
    publication: "J",
    access: ResearchSourceAccess.FULL_TEXT,
    state: ResearchSourceState.READ,
    position: i,
    sourceCard: {
      objective: `Whether ${TOPICS[i]} matters.`,
      method: { design: "", sample: "", instrument: "", setting: "", yearOfData: "" },
      findings: [{ id: `f${i}`, claim: `${TOPICS[i]} finding`, pageRef: "p. 1" }],
      limitations: [],
      relevanceToQuestion: "",
    },
  };
}

type Row = { id: string; role: "USER" | "ASSISTANT"; content: string; researchSourceIds?: string[] };
const project = "project-one";
const NARROW = "How do sleep duration, screen time and homework load relate?";
const q = (id: string, content: string): Row => ({ id, role: "USER", content });
const a = (id: string, content: string, researchSourceIds: string[] = []): Row => ({ id, role: "ASSISTANT", content, researchSourceIds });

let thread: Row[];
let flags: Record<string, { reason: string; note: string | null }>;
let info: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.resetAllMocks();
  info = vi.spyOn(console, "info").mockImplementation(() => {});
  thread = [q("m1", NARROW), a("m2", "Sleep and screens [S1][S3].", ["s0", "s1", "s2"])];
  flags = {};
  mocks.findSources.mockResolvedValue(Array.from({ length: 12 }, (_, i) => row(i)));
  mocks.findSession.mockImplementation(async (args: { where: { id: string; userId: string }; select: { messages: { take?: number } } }) => {
    if (args.where.id !== "chat-1" || args.where.userId !== "owner") return null;
    const take = args.select.messages.take;
    return { id: "chat-1", messages: take ? thread.slice(-take).reverse() : thread };
  });
  mocks.findFlag.mockImplementation(async ({ where }: { where: { messageId: string; userId: string } }) =>
    where.userId === "owner" ? flags[where.messageId] ?? null : null);
  mocks.findFlags.mockImplementation(async ({ where }: { where: { messageId: { in: string[] } } }) =>
    where.messageId.in.filter((id) => flags[id]).map((id) => ({ messageId: id, reason: flags[id].reason })));
  mocks.findMessages.mockImplementation(async () => thread);
  mocks.createMessage.mockResolvedValue({ id: "m-new" });
  mocks.updateSession.mockResolvedValue({ id: "chat-1", title: "t", updatedAt: new Date("2026-01-03") });
  mocks.createSession.mockResolvedValue({ id: "chat-new", title: "t", updatedAt: new Date("2026-01-03") });
  mocks.readProject.mockResolvedValue({ id: project, title: "Sleep", field: "psychology", archivedAt: null, template: "FIVE_CHAPTER" });
  mocks.streamReply.mockImplementation(async function* () {
    yield { type: "meta", provider: "GEMINI", model: "fixture" };
    yield { type: "chunk", text: "A grounded answer [S1]." };
  });
  mocks.beginTurn.mockResolvedValue({ run: (work: () => Promise<void>) => work(), settle: async () => ({}) });
});

function send(body: Record<string, unknown>) {
  return POST(new NextRequest("http://localhost/api/research/messages", {
    method: "POST",
    body: JSON.stringify({ projectId: project, ...body }),
  }));
}
function quote(body: Record<string, unknown> = {}) {
  return QUOTE(new NextRequest("http://localhost/api/research/messages/quote", {
    method: "POST",
    body: JSON.stringify({ projectId: project, sessionId: "chat-1", messageId: "m2", ...body }),
  }));
}
async function events(response: Response) {
  return (await response.text()).trim().split("\n").map((line) => JSON.parse(line));
}
const modelCall = () => mocks.streamReply.mock.calls[0][0] as { message: string; history: { role: string; content: string }[]; document: { extractedText: string } };
function nothingWritten() {
  expect(mocks.createMessage).not.toHaveBeenCalled();
  expect(mocks.updateSession).not.toHaveBeenCalled();
  expect(mocks.createSession).not.toHaveBeenCalled();
  expect(mocks.beginTurn).not.toHaveBeenCalled();
  expect(mocks.streamReply).not.toHaveBeenCalled();
}

describe("a normal turn", () => {
  it("sends a narrow question only its 3 papers, with the rest listed, and calls the provider once", async () => {
    const all = await events(await send({ message: NARROW }));
    expect(mocks.streamReply).toHaveBeenCalledTimes(1);
    const text = modelCall().document.extractedText;
    expect(text).toContain("The 3 sources:");
    for (const id of [0, 2, 6]) expect(text).toContain(`Title: ${row(id).title}`);
    expect(text).not.toContain(`Title: ${row(1).title}`);
    expect(text).toContain(NOT_SENT_HEADER);
    expect(text).toContain("Author1 2011 · Study of teacher workload number 1");
    expect(all.find((event) => event.type === "session")).toMatchObject({ sourceIds: ["s0", "s2", "s6"] });
    expect(mocks.createMessage.mock.calls[0][0].data.researchSourceIds).toEqual(["s0", "s2", "s6"]);
  });

  it("logs how many history characters a follow-up carried", async () => {
    thread = [q("m1", NARROW), a("m2", storeResearchReply("Sleep matters [S1].", false), ["s0", "s2", "s6"])];
    await events(await send({ sessionId: "chat-1", message: "Why?" }));
    const chars = modelCall().history.reduce((total: number, entry: { content: string }) => total + entry.content.length, 0);
    expect(chars).toBeGreaterThan(0);
    const line = info.mock.calls.at(-1)?.[0] as string;
    expect(line.startsWith("[research.chat] papers given=")).toBe(true);
    expect(line.endsWith(` historyChars=${chars}`)).toBe(true);
  });

  it("tells the client how many papers the reply was given, on saved and interrupted", async () => {
    const saved = (await events(await send({ message: NARROW }))).find((event) => event.type === "saved");
    expect(saved).toMatchObject({ messageId: "m-new", givenCount: 3, availableCount: 12 });
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.streamReply.mockImplementation(async function* () {
      yield { type: "chunk", text: "First sentence is done [S1]. Then it" };
      throw new Error("cut");
    });
    const interrupted = (await events(await send({ message: "Explain Author4 2014" }))).find((event) => event.type === "interrupted");
    expect(interrupted).toMatchObject({ givenCount: 1, availableCount: 12 });
  });

  it("logs one line per metered turn: counts, mode and reason, no ids", async () => {
    await events(await send({ message: NARROW }));
    expect(info).toHaveBeenCalledTimes(1);
    expect(info).toHaveBeenCalledWith("[research.chat] papers given=3 available=12 mode=subset reason=subset historyChars=0");
    info.mockClear();
    await events(await send({ message: "Compare all my sources" }));
    expect(info).toHaveBeenCalledWith("[research.chat] papers given=12 available=12 mode=all reason=whole-project historyChars=0");
  });

  it("sends the papers the last replies cited for a follow-up, relabelled for this pack", async () => {
    thread = [
      q("m1", "Tell me about class size and tutoring"),
      a("m2", "Class size matters [S2]; tutoring helps [S3].", ["s9", "s4", "s5"]),
    ];
    const all = await events(await send({ sessionId: "chat-1", message: "What about the second one?" }));
    expect(all.find((event) => event.type === "session")).toMatchObject({ sourceIds: ["s4", "s5"] });
    expect(modelCall().history).toEqual([
      { role: "USER", content: "Tell me about class size and tutoring" },
      { role: "ASSISTANT", content: "Class size matters [S1]; tutoring helps [S2]." },
    ]);
  });

  it("writes an earlier citation to a paper outside this pack as (Author Year)", async () => {
    thread = [q("m1", "What about campus noise?"), a("m2", "Noise hurts sleep [S1] and focus [@s8#f8].", ["s8"])];
    await events(await send({ sessionId: "chat-1", message: NARROW }));
    expect(modelCall().document.extractedText).not.toContain(`Title: ${row(8).title}`);
    expect(modelCall().history.at(-1)).toEqual({ role: "ASSISTANT", content: "Noise hurts sleep (Author8 2018) and focus (Author8 2018)." });
  });
});

describe("Continue", () => {
  const allIds = Array.from({ length: 12 }, (_, i) => `s${i}`);

  it("goes back to all 12 papers the cut-off reply was given, though it cited 1", async () => {
    thread = [q("m1", "Compare my sources on sleep"), a("m2", storeResearchReply("Sleep matters [S2]. Then it", true), allIds)];
    const all = await events(await send({ sessionId: "chat-1", message: continueResearchReply }));
    expect(modelCall().document.extractedText).toContain("The 12 sources:");
    expect(all.find((event) => event.type === "session")).toMatchObject({ sourceIds: allIds });
    expect(mocks.createMessage.mock.calls.at(-1)![0].data.researchSourceIds).toEqual(allIds);
  });

  it("goes back to the cut-off reply's own subset, ignoring papers no longer readable", async () => {
    thread = [q("m1", NARROW), a("m2", storeResearchReply("Sleep matters [S1]. Then it", true), ["s0", "s2", "gone"])];
    const all = await events(await send({ sessionId: "chat-1", message: continueResearchReply }));
    expect(all.find((event) => event.type === "session")).toMatchObject({ sourceIds: ["s0", "s2"] });
  });

  it("sends all papers when none of the cut-off reply's papers is still readable", async () => {
    thread = [q("m1", NARROW), a("m2", storeResearchReply("Sleep matters. Then it", true), ["gone"])];
    const all = await events(await send({ sessionId: "chat-1", message: continueResearchReply }));
    expect(all.find((event) => event.type === "session")).toMatchObject({ sourceIds: allIds });
  });
});

describe("Ask again using all", () => {
  async function fullEstimate(question: string, history: { role: "USER" | "ASSISTANT"; content: string }[] = []) {
    const context = await buildResearchChatContext("owner", project, "Sleep", { all: true });
    return estimateChatTurn({ message: question, history, document: context!.document }).credits;
  }

  it("needs no flag: sends every paper and the question alone, stores the ALL marker, charges at most the quote", async () => {
    const quoted = await quote({ mode: "all" });
    expect(quoted.status).toBe(200);
    const { credits, question } = await quoted.json();
    expect(question).toBe(NARROW);
    // The quote prices the full pack.
    expect(credits).toBe(await fullEstimate(NARROW));

    const response = await send({ sessionId: "chat-1", intent: "ask-all", messageId: "m2", quotedCredits: credits });
    expect(response.status).toBe(200);
    const all = await events(response);
    expect(mocks.findFlag).not.toHaveBeenCalled();
    expect(mocks.streamReply).toHaveBeenCalledTimes(1);
    expect(modelCall().message).toBe(NARROW);
    expect(modelCall().document.extractedText).toContain("The 12 sources:");
    expect(modelCall().document.extractedText).not.toContain(NOT_SENT_HEADER);
    expect(mocks.beginTurn.mock.calls[0][0]).toMatchObject({ estimate: { credits }, capChargeAtHold: true });
    const stored = mocks.updateSession.mock.calls[0][0].data.messages.create.content as string;
    expect(stored).toBe(storeAskAgainQuestion(NARROW, "ALL"));
    expect(readAskAgainQuestion(stored)).toEqual({ text: NARROW, reason: "ALL" });
    expect(all.find((event) => event.type === "saved")).toMatchObject({ givenCount: 12, availableCount: 12, canAskAgain: true });
    expect(info).toHaveBeenCalledWith("[research.chat] papers given=12 available=12 mode=all reason=whole-project historyChars=0");
  });

  it("sends only the messages before the question as history", async () => {
    thread = [q("e0", "Earlier?"), a("e1", "Earlier answer [S1].", ["s3"]), q("m1", NARROW), a("m2", "Narrow [S1].", ["s0"]), q("m3", "Later"), a("m4", "Later answer.")];
    const { credits } = await (await quote({ mode: "all" })).json();
    await events(await send({ sessionId: "chat-1", intent: "ask-all", messageId: "m2", quotedCredits: credits }));
    expect(modelCall().history).toEqual([{ role: "USER", content: "Earlier?" }, { role: "ASSISTANT", content: "Earlier answer [S4]." }]);
    expect(credits).toBe(await fullEstimate(NARROW, modelCall().history as { role: "USER" | "ASSISTANT"; content: string }[]));
  });

  it("runs nothing when the estimate is above the quote: 409 with the new price", async () => {
    const { credits } = await (await quote({ mode: "all" })).json();
    const response = await send({ sessionId: "chat-1", intent: "ask-all", messageId: "m2", quotedCredits: credits - 1 });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ quote: credits });
    nothingWritten();
  });

  it("is 404 for another user's chat or an unknown message, and 400 for an unknown quote mode", async () => {
    expect((await send({ sessionId: "chat-other", intent: "ask-all", messageId: "m2", quotedCredits: 10_000 })).status).toBe(404);
    expect((await send({ sessionId: "chat-1", intent: "ask-all", messageId: "nope", quotedCredits: 10_000 })).status).toBe(404);
    expect((await quote({ mode: "all", sessionId: "chat-other" })).status).toBe(404);
    expect((await quote({ mode: "all", messageId: "nope" })).status).toBe(404);
    expect((await quote({ mode: "everything" })).status).toBe(400);
    nothingWritten();
  });
});

describe("Ask again after a flag", () => {
  it("makes a fresh selection for the re-asked question, quoted and charged alike", async () => {
    flags = { m2: { reason: "WRONG_PAPER", note: null } };
    const { credits } = await (await quote()).json();
    await events(await send({ sessionId: "chat-1", intent: "ask-again", messageId: "m2", quotedCredits: credits }));
    expect(modelCall().document.extractedText).toContain("The 3 sources:");
    expect(modelCall().message.startsWith(`${NARROW}\n\n`)).toBe(true);
    expect(mocks.beginTurn.mock.calls[0][0].estimate.credits).toBe(credits);
    expect(info).toHaveBeenCalledWith("[research.chat] papers given=3 available=12 mode=subset reason=subset historyChars=0");
  });
});
