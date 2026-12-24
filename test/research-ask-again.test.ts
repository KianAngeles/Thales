import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findSession: vi.fn(),
  updateSession: vi.fn(),
  createSession: vi.fn(),
  createMessage: vi.fn(),
  findMessages: vi.fn(),
  findFlag: vi.fn(),
  findFlags: vi.fn(),
  readProject: vi.fn(),
  buildContext: vi.fn(),
  configured: vi.fn(),
  streamReply: vi.fn(),
  beginTurn: vi.fn(),
  estimate: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/src/lib/db/client", () => ({
  prisma: {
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
vi.mock("@/src/features/research/server/research-chat", () => ({ buildResearchChatContext: mocks.buildContext }));
vi.mock("@/src/features/study-partner/server/chain", () => ({
  isAnyChatProviderConfigured: mocks.configured,
  streamStudyPartnerReply: mocks.streamReply,
}));
vi.mock("@/src/features/settings/server/read", () => ({ readPreferences: async () => ({}) }));
vi.mock("@/src/features/usage/domain/estimates", () => ({ estimateChatTurn: mocks.estimate }));
vi.mock("@/src/features/usage/server/meter", () => ({ beginMeteredTurn: mocks.beginTurn, isUsageLimitError: vi.fn() }));

import { POST } from "@/app/api/research/messages/route";
import { POST as QUOTE } from "@/app/api/research/messages/quote/route";
import { buildAskAgainTurn, HISTORY_WINDOW, nothingMoreMessage, prepareAskAgain } from "@/src/features/research/server/ask-again";
import {
  continueResearchReply,
  readAskAgainQuestion,
  storeAskAgainQuestion,
  storeResearchReply,
} from "@/src/features/research/domain/chat-reply";
import { replyFlagNotice } from "@/src/features/research/domain/reply-flags";

type Row = { id: string; role: "USER" | "ASSISTANT"; content: string; researchSourceIds?: string[] };
const project = "project-one";
const turnFor = async (userId: string, sessionId: string, messageId: string) =>
  (await buildAskAgainTurn({ userId, displayName: null, projectId: project, projectTitle: "Sleep", sessionId, messageId, mode: "flag" })).turn;
const context = {
  document: { kind: "doc", notes: "", extractedText: "" }, sourceCount: 1, sourceIds: ["s1"], findingIdsBySource: {}, excluded: [],
  availableCount: 1, selection: { ids: ["s1"], mode: "all", reason: "small-project" }, notSent: [],
};
const q = (id: string, content: string): Row => ({ id, role: "USER", content });
const a = (id: string, content = "An answer.", researchSourceIds?: string[]): Row =>
  ({ id, role: "ASSISTANT", content, ...(researchSourceIds ? { researchSourceIds } : {}) });

let thread: Row[];
let flags: Record<string, { reason: string; note: string | null }>;

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "info").mockImplementation(() => {});
  thread = [q("m1", "Does sleep help memory?"), a("m2", "No, it hurts.")];
  flags = { m2: { reason: "NOT_WHAT_PAPER_SAYS", note: null } };
  mocks.findSession.mockImplementation(async (args: { where: { id: string }; select: { messages: { take?: number } } }) => {
    if (args.where.id !== "chat-1") return null;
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
  mocks.configured.mockReturnValue(true);
  mocks.readProject.mockResolvedValue({ id: project, title: "Sleep", field: "psychology", archivedAt: null, template: "FIVE_CHAPTER" });
  mocks.buildContext.mockResolvedValue(context);
  mocks.estimate.mockImplementation(({ message, history }: { message: string; history: { content: string }[] }) => ({
    credits: message.length + history.reduce((n, h) => n + h.content.length, 0),
  }));
  mocks.streamReply.mockImplementation(async function* () {
    yield { type: "meta", provider: "GEMINI", model: "fixture" };
    yield { type: "chunk", text: "A grounded answer." };
  });
  mocks.beginTurn.mockResolvedValue({ run: (work: () => Promise<void>) => work(), settle: async () => ({}) });
});

const composed = (question: string, instruction: string) => `${question}\n\n${instruction}`;
const asNote = (note: string) => `The student flagged the previous answer to this question as: Not what the paper says. Their note: "${note}" Answer again using only what the source notes say, and cite every claim.`;
const plain = "The student flagged the previous answer to this question as: Not what the paper says. Answer again using only what the source notes say, and cite every claim.";

function ask(extra: Record<string, unknown> = {}) {
  return POST(new NextRequest("http://localhost/api/research/messages", {
    method: "POST",
    body: JSON.stringify({ projectId: project, intent: "ask-again", sessionId: "chat-1", messageId: "m2", quotedCredits: 10_000, ...extra }),
  }));
}
function quote(extra: Record<string, unknown> = {}) {
  return QUOTE(new NextRequest("http://localhost/api/research/messages/quote", {
    method: "POST",
    body: JSON.stringify({ projectId: project, sessionId: "chat-1", messageId: "m2", ...extra }),
  }));
}
async function events(response: Response) {
  return (await response.text()).trim().split("\n").map((line) => JSON.parse(line));
}
function nothingWritten() {
  expect(mocks.createMessage).not.toHaveBeenCalled();
  expect(mocks.updateSession).not.toHaveBeenCalled();
  expect(mocks.createSession).not.toHaveBeenCalled();
  expect(mocks.beginTurn).not.toHaveBeenCalled();
  expect(mocks.streamReply).not.toHaveBeenCalled();
}

describe("buildAskAgainTurn", () => {
  it("builds the question, reason and instruction with the label and note", async () => {
    flags.m2.note = "Paper 2 says the opposite";
    const turn = await turnFor("owner", "chat-1", "m2");
    expect(turn).toEqual({
      question: "Does sleep help memory?", reason: "NOT_WHAT_PAPER_SAYS", historyFor: expect.any(Function), instruction: asNote("Paper 2 says the opposite"), givenIds: [],
    });
  });

  it("omits the note clause when there is no note", async () => {
    expect((await turnFor("owner", "chat-1", "m2"))?.instruction).toBe(plain);
  });

  it("ends the history before the flagged question and keeps at most HISTORY_WINDOW messages", async () => {
    const earlier: Row[] = Array.from({ length: 15 }, (_, i) => (i % 2 === 0 ? q(`e${i}`, `question ${i}`) : a(`e${i}`, `answer ${i}`)));
    thread = [...earlier, q("m1", storeAskAgainQuestion("Again?", "UNCLEAR")), a("m2"), q("m3", "Later question"), a("m4")];
    flags = { m2: { reason: "UNCLEAR", note: null }, e1: { reason: "OTHER", note: "secret note" } };
    const turn = await turnFor("owner", "chat-1", "m2");
    const history = turn!.historyFor(context as never);
    expect(turn!.question).toBe("Again?");
    expect(history).toHaveLength(HISTORY_WINDOW);
    expect(history.at(-1)).toEqual({ role: "USER", content: "question 14" });
    expect(history.map((h) => h.content).join("\n")).not.toContain("Later question");
    expect(history.map((h) => h.content).join("\n")).not.toContain("secret note");
  });

  it("applies the history rules: an earlier flagged reply is the notice", async () => {
    thread = [q("e0", "First?"), a("e1", "Wrong."), q("m1", "Second?"), a("m2")];
    flags = { m2: { reason: "UNCLEAR", note: null }, e1: { reason: "WRONG_PAPER", note: null } };
    const turn = await turnFor("owner", "chat-1", "m2");
    expect(turn!.historyFor(context as never)).toEqual([{ role: "USER", content: "First?" }, { role: "ASSISTANT", content: replyFlagNotice("WRONG_PAPER") }]);
  });

  it("is null for an unflagged reply, a user message, another user's flag or chat", async () => {
    delete flags.m2;
    expect(await turnFor("owner", "chat-1", "m2")).toBeNull();
    flags = { m2: { reason: "UNCLEAR", note: null } };
    expect(await turnFor("owner", "chat-1", "m1")).toBeNull();
    expect(await turnFor("someone-else", "chat-1", "m2")).toBeNull();
    expect(await turnFor("owner", "chat-other", "m2")).toBeNull();
  });

  it("selects afresh for the re-asked question, with the papers the two replies before it cited", async () => {
    thread = [
      q("e0", "First?"), a("e1", "One [S1].", ["old"]),
      q("e2", "Second?"), a("e3", "Two [S2][@s7#f1].", ["s6", "s5"]),
      q("e4", "Third?"), a("e5", "Three [S1].", ["s9"]),
      q("m1", "Does sleep help memory?"), a("m2", "Flagged [S1].", ["s1"]),
    ];
    flags = { m2: { reason: "UNCLEAR", note: null } };
    await turnFor("owner", "chat-1", "m2");
    expect(mocks.buildContext).toHaveBeenCalledWith("owner", project, "Sleep", {
      question: "Does sleep help memory?", recentCitedIds: ["s9", "s5", "s7"],
    });
  });

  it("asks with every paper and no instruction for mode all, flag or not", async () => {
    delete flags.m2;
    const { turn } = await buildAskAgainTurn({ userId: "owner", displayName: null, projectId: project, projectTitle: "Sleep", sessionId: "chat-1", messageId: "m2", mode: "all" });
    expect(turn).toEqual({ question: "Does sleep help memory?", reason: "ALL", historyFor: expect.any(Function), instruction: null, givenIds: [] });
    expect(turn!.historyFor(context as never)).toEqual([]);
    expect(mocks.buildContext).toHaveBeenCalledWith("owner", project, "Sleep", { all: true, question: "Does sleep help memory?" });
    expect(mocks.findFlag).not.toHaveBeenCalled();
  });

  it("re-asks the real question for a reply that followed Continue, and is null when there is none", async () => {
    thread = [q("m1", "Does sleep help memory?"), a("m2", storeResearchReply("Half an", true)), q("m3", continueResearchReply), a("m4")];
    flags = { m4: { reason: "UNCLEAR", note: null } };
    expect((await turnFor("owner", "chat-1", "m4"))?.question).toBe("Does sleep help memory?");
    thread = [q("m3", continueResearchReply), a("m4")];
    expect(await turnFor("owner", "chat-1", "m4")).toBeNull();
  });
});

describe("POST /api/research/messages/quote", () => {
  it("returns the price and question without metering or writing", async () => {
    const response = await quote();
    expect(response.status).toBe(200);
    const question = "Does sleep help memory?";
    expect(await response.json()).toEqual({ credits: composed(question, plain).length, question, givenCount: 1, availableCount: 1 });
    nothingWritten();
  });

  it("quotes exactly what the messages route then meters", async () => {
    const { credits } = await (await quote()).json();
    await ask({ quotedCredits: credits });
    expect(mocks.beginTurn.mock.calls[0][0].estimate.credits).toBe(credits);
  });

  it("is 404 for another user's, an unflagged or a missing message, and writes nothing", async () => {
    delete flags.m2;
    expect((await quote()).status).toBe(404);
    expect((await quote({ messageId: "nope" })).status).toBe(404);
    expect((await quote({ sessionId: "chat-other" })).status).toBe(404);
    flags.m2 = { reason: "UNCLEAR", note: null };
    mocks.findFlag.mockResolvedValue(null); // the flag belongs to someone else
    expect((await quote()).status).toBe(404);
    nothingWritten();
  });

  it("quotes an archived project with sources, is 409 with nothing readable, and 404 for a missing project", async () => {
    mocks.readProject.mockResolvedValue({ id: project, title: "Sleep", archivedAt: new Date() });
    expect((await quote()).status).toBe(200);
    mocks.buildContext.mockResolvedValue(null);
    expect((await quote()).status).toBe(409);
    mocks.readProject.mockResolvedValue({ id: project, title: "Sleep", archivedAt: null });
    expect((await quote()).status).toBe(409);
    mocks.readProject.mockResolvedValue(null);
    expect((await quote()).status).toBe(404);
    nothingWritten();
  });

  it("is 503 without a provider, so no price is shown for a turn that cannot run", async () => {
    mocks.configured.mockReturnValue(false);
    const response = await quote();
    expect(response.status).toBe(503);
    expect((await response.json()).message).toBe("Thales can't reach its AI right now. Nothing was saved. Please try again later.");
    nothingWritten();
  });
});

describe("POST /api/research/messages, intent ask-again", () => {
  it("stores the marker question, calls the provider once with the instruction, and never stores the instruction", async () => {
    thread = [q("e0", "Earlier?"), a("e1", "Earlier answer."), q("m1", "Does sleep help memory?"), a("m2")];
    const response = await ask();
    expect(response.status).toBe(200);
    expect(mocks.streamReply).toHaveBeenCalledTimes(1);
    expect(mocks.streamReply.mock.calls[0][0]).toMatchObject({
      message: composed("Does sleep help memory?", plain),
      history: [{ role: "USER", content: "Earlier?" }, { role: "ASSISTANT", content: "Earlier answer." }],
      grounding: "strict",
    });
    const stored = mocks.updateSession.mock.calls[0][0].data.messages.create.content as string;
    expect(readAskAgainQuestion(stored)).toEqual({ text: "Does sleep help memory?", reason: "NOT_WHAT_PAPER_SAYS" });
    expect(stored).toBe(storeAskAgainQuestion("Does sleep help memory?", "NOT_WHAT_PAPER_SAYS"));
    expect(stored).not.toContain("Answer again");
    expect(mocks.updateSession.mock.calls[0][0].where.id).toBe("chat-1");
    const [session, , , saved] = await events(response);
    expect(session).toMatchObject({ type: "session", sessionId: "chat-1" });
    expect(saved).toMatchObject({ type: "saved", messageId: "m-new", canAskAgain: true });
  });

  it("needs no message, but a whole-number quotedCredits and a message id", async () => {
    for (const bad of [{ quotedCredits: -1 }, { quotedCredits: 1.5 }, { quotedCredits: "9" }, { quotedCredits: undefined }, { messageId: "" }, { sessionId: "" }]) {
      expect((await ask(bad)).status).toBe(400);
    }
    nothingWritten();
  });

  it("is 404 for another user's, an unflagged or a question-less reply, writing nothing", async () => {
    mocks.findFlag.mockResolvedValue(null);
    expect((await ask()).status).toBe(404);
    mocks.findFlag.mockImplementation(async () => ({ reason: "UNCLEAR", note: null }));
    thread = [q("m3", continueResearchReply), a("m2")];
    expect((await ask()).status).toBe(404);
    expect((await ask({ messageId: "nope" })).status).toBe(404);
    nothingWritten();
  });

  it("runs normally on an archived project with sources, and 409s a project with no readable sources, saving nothing", async () => {
    mocks.readProject.mockResolvedValue({ id: project, title: "Sleep", archivedAt: new Date() });
    const archived = await ask();
    expect(archived.status).toBe(200);
    await events(archived);
    expect(mocks.streamReply).toHaveBeenCalledTimes(1);
    vi.clearAllMocks();
    mocks.buildContext.mockResolvedValue(null);
    for (const archivedAt of [new Date(), null]) {
      mocks.readProject.mockResolvedValue({ id: project, title: "Sleep", archivedAt });
      const response = await ask();
      expect(response.status).toBe(409);
      expect((await response.json()).message).toMatch(/Add a source/);
    }
    nothingWritten();
  });

  it("is 503 without a provider, writing nothing", async () => {
    mocks.configured.mockReturnValue(false);
    const response = await ask();
    expect(response.status).toBe(503);
    expect((await response.json()).message).toBe("Thales can't reach its AI right now. Nothing was saved. Please try again later.");
    nothingWritten();
  });

  it("runs nothing when the price rose since the quote: 409 with the new price", async () => {
    const { credits } = await (await quote()).json();
    // The project gained sources, so the same turn now costs more.
    mocks.buildContext.mockResolvedValue({ ...context, document: { kind: "bigger", notes: "", extractedText: "" } });
    mocks.estimate.mockReturnValue({ credits: credits + 40 });
    const response = await ask({ quotedCredits: credits });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ quote: credits + 40 });
    nothingWritten();
  });

  it("caps the charge at the hold, and stores that charge, for an ask-again turn only", async () => {
    await ask();
    expect(mocks.beginTurn.mock.calls[0][0]).toMatchObject({ capChargeAtHold: true, storeChargedCredits: true });
    mocks.beginTurn.mockClear();
    await events(await POST(new NextRequest("http://localhost/api/research/messages", {
      method: "POST",
      body: JSON.stringify({ projectId: project, sessionId: "chat-1", message: "And naps?" }),
    })));
    // An ordinary message is metered exactly as it always was.
    expect(Object.keys(mocks.beginTurn.mock.calls[0][0]).sort()).toEqual(["estimate", "feature", "needsGemini", "timeZone", "userId"]);
  });

  it.each(["ask-again", "ask-all"])("%s: a made-up price can only stop it, never change what it holds", async (intent) => {
    mocks.estimate.mockReturnValue({ credits: 50 });
    // The last is past what a number holds exactly, so it counts as no price at all.
    for (const quotedCredits of [0, 49, 1e21]) {
      const refused = await ask({ intent, quotedCredits });
      expect(refused.status).toBe(409);
      expect(await refused.json()).toMatchObject({ quote: 50 });
    }
    nothingWritten();

    expect((await ask({ intent, quotedCredits: 999_999 })).status).toBe(200);
    expect(mocks.beginTurn).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ estimate: { credits: 50 }, capChargeAtHold: true }));
  });

  it("is 404 for another user's chat, scoped to the owner's project, writing and metering nothing", async () => {
    expect((await ask({ sessionId: "chat-other" })).status).toBe(404);
    nothingWritten();
    expect((await quote({ sessionId: "chat-other" })).status).toBe(404);
    nothingWritten();
    for (const [args] of mocks.findSession.mock.calls) {
      expect(args.where).toMatchObject({ userId: "owner", researchProjectId: project, researchProject: { userId: "owner" } });
    }
    expect(mocks.findSession).toHaveBeenCalled();
  });

  it("runs when the price fell or held", async () => {
    mocks.estimate.mockReturnValue({ credits: 50 });
    expect((await ask({ quotedCredits: 50 })).status).toBe(200);
    expect(mocks.beginTurn).toHaveBeenCalledTimes(1);
  });
});

describe("asking again using all when no more papers fit", () => {
  const ids = (n: number) => Array.from({ length: n }, (_, i) => `s${i}`);
  // Twelve papers in the project; the first `sent` fit, the rest are not sent.
  const sending = (sent: string[], available = ids(12)) => ({
    ...context, sourceCount: sent.length, sourceIds: sent, availableCount: available.length,
    selection: { ids: sent, mode: "all", reason: "small-project" },
    notSent: available.filter((id) => !sent.includes(id)).map((id) => ({ id, label: id, cite: id })),
  });
  const papers = (sent: number) => sending(ids(sent));
  const askAll = { userId: "owner", displayName: null, projectId: project, projectTitle: "Sleep", sessionId: "chat-1", messageId: "m2" } as const;
  const sendAll = (extra: Record<string, unknown> = {}) => ask({ intent: "ask-all", ...extra });
  const quoteAll = () => quote({ mode: "all" });
  const refusal = { message: nothingMoreMessage(7, 12) };

  beforeEach(() => {
    thread = [q("m1", "Does sleep help memory?"), a("m2", "An answer.", ids(7))];
    mocks.buildContext.mockResolvedValue(papers(7));
  });

  it("words it with both counts", () => {
    expect(nothingMoreMessage(7, 12)).toBe("This reply already used every paper that fits right now (7 of 12). Try again later, when all 12 can be sent.");
  });

  it("words it without a wait when the reply already used every paper", () => {
    expect(nothingMoreMessage(5, 5)).toBe("This reply already used all 5 papers.");
    expect(nothingMoreMessage(1, 1)).toBe("This reply already used the only paper.");
  });

  it("both routes send that wording when the reply already used every paper", async () => {
    mocks.buildContext.mockResolvedValue(sending(ids(7), ids(7)));
    const quoted = await quoteAll();
    expect(quoted.status).toBe(409);
    expect(await quoted.json()).toEqual({ message: "This reply already used all 7 papers." });
    const sent = await sendAll();
    expect(sent.status).toBe(409);
    expect(await sent.json()).toEqual({ message: "This reply already used all 7 papers." });
    nothingWritten();
  });

  it("prepareAskAgain all: as many papers as the reply was given is nothing-more, and nothing is priced", async () => {
    expect(await prepareAskAgain({ ...askAll, mode: "all" })).toEqual({ status: "nothing-more", given: 7, available: 12 });
    expect(mocks.estimate).not.toHaveBeenCalled();
  });

  it("prepareAskAgain all: fewer papers than the reply was given is nothing-more too", async () => {
    mocks.buildContext.mockResolvedValue(papers(5));
    expect(await prepareAskAgain({ ...askAll, mode: "all" })).toEqual({ status: "nothing-more", given: 7, available: 12 });
  });

  it("prepareAskAgain all: more papers than the reply was given is ready, priced as before", async () => {
    mocks.buildContext.mockResolvedValue(papers(12));
    const prepared = await prepareAskAgain({ ...askAll, mode: "all" });
    expect(prepared.status).toBe("ready");
    expect(mocks.estimate).toHaveBeenCalledTimes(1);
  });

  it("prepareAskAgain all: a different set of papers of the same size is priced", async () => {
    mocks.buildContext.mockResolvedValue(sending(ids(12).slice(5)));
    const prepared = await prepareAskAgain({ ...askAll, mode: "all" });
    expect(prepared.status).toBe("ready");
    expect(mocks.estimate).toHaveBeenCalledTimes(1);
  });

  it("prepareAskAgain all: a paper the reply never had is priced, even with fewer papers in all", async () => {
    // Two of the reply's seven are deleted and one new paper is added: six now, all sent.
    const now = [...ids(5), "s20"];
    mocks.buildContext.mockResolvedValue(sending(now, now));
    expect((await prepareAskAgain({ ...askAll, mode: "all" })).status).toBe("ready");
  });

  it("prepareAskAgain all: papers deleted since the reply count only if they still exist, never \"7 of 5\"", async () => {
    mocks.buildContext.mockResolvedValue(sending(ids(5), ids(5)));
    expect(await prepareAskAgain({ ...askAll, mode: "all" })).toEqual({ status: "nothing-more", given: 5, available: 5 });
    expect(mocks.estimate).not.toHaveBeenCalled();
  });

  it("prepareAskAgain all: a reply with nothing recorded counts as none given, so it is never refused", async () => {
    thread = [q("m1", "Does sleep help memory?"), a("m2")];
    expect((await prepareAskAgain({ ...askAll, mode: "all" })).status).toBe("ready");
    thread = [q("m1", "Does sleep help memory?"), { ...a("m2"), researchSourceIds: null as never }];
    expect((await prepareAskAgain({ ...askAll, mode: "all" })).status).toBe("ready");
  });

  it("prepareAskAgain flag mode never returns nothing-more", async () => {
    expect((await prepareAskAgain({ ...askAll, mode: "flag" })).status).toBe("ready");
  });

  it("the quote route answers 409 with the message alone, and holds nothing", async () => {
    const response = await quoteAll();
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual(refusal);
    nothingWritten();
    expect(mocks.estimate).not.toHaveBeenCalled();
  });

  it("the messages route answers 409 with the message alone for ask-all: nothing metered, saved or streamed", async () => {
    const response = await sendAll();
    expect(response.status).toBe(409);
    // No `quote`: the client reads a 409 carrying one as a new price.
    expect(await response.json()).toEqual(refusal);
    nothingWritten();
  });

  it("the quote route still prices a plan that sends more papers", async () => {
    mocks.buildContext.mockResolvedValue(papers(12));
    const response = await quoteAll();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ givenCount: 12, availableCount: 12 });
  });

  it("keeps its order: no provider is 503 before nothing-more", async () => {
    mocks.configured.mockReturnValue(false);
    expect((await quoteAll()).status).toBe(503);
    expect((await sendAll()).status).toBe(503);
    nothingWritten();
  });
});

describe("saved and interrupted events", () => {
  async function turnEvents(message: string) {
    return events(await POST(new NextRequest("http://localhost/api/research/messages", {
      method: "POST",
      body: JSON.stringify({ projectId: project, sessionId: "chat-1", message }),
    })));
  }

  it("a normal turn carries the stored message id and canAskAgain true", async () => {
    const saved = (await turnEvents("And what about naps?")).find((e) => e.type === "saved");
    expect(saved).toMatchObject({ messageId: "m-new", canAskAgain: true });
  });

  it("an interrupted turn carries them too", async () => {
    mocks.streamReply.mockImplementation(async function* () {
      yield { type: "meta", provider: "GEMINI", model: "fixture" };
      yield { type: "chunk", text: "First sentence is done. Then it" };
      throw new Error("cut");
    });
    const event = (await turnEvents("And what about naps?")).find((e) => e.type === "interrupted");
    expect(event).toMatchObject({ messageId: "m-new", canAskAgain: true });
  });

  it("a Continue turn can ask again only when a real question stands behind it", async () => {
    thread = [q("m1", "Does sleep help memory?"), a("m2", storeResearchReply("Half", true)), q("m3", continueResearchReply), a("m-new")];
    expect((await turnEvents(continueResearchReply)).find((e) => e.type === "saved")).toMatchObject({ messageId: "m-new", canAskAgain: true });
    thread = [q("m3", continueResearchReply), a("m-new")];
    expect((await turnEvents(continueResearchReply)).find((e) => e.type === "saved")).toMatchObject({ messageId: "m-new", canAskAgain: false });
  });
});
