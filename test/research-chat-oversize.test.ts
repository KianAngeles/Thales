import { AiProvider, ResearchSourceAccess, ResearchSourceState } from "@prisma/client";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// A research question bigger than one Groq request can carry. It used to be
// sent with the middle of the pack cut out, part way through a card, and saved
// as an answer from every paper. The real routes, context, chain, meter and
// provider client run here; the database, sign-in, Gemini and network do not.

const mocks = vi.hoisted(() => ({
  sources: vi.fn(),
  thread: vi.fn(),
  saveQuestion: vi.fn(),
  saveReply: vi.fn(),
  googleAi: vi.fn(), period: vi.fn(),
  reserve: vi.fn(),
  settle: vi.fn(),
  release: vi.fn(),
  groq: vi.fn(),
  openRouter: vi.fn(),
  geminiConfigured: vi.fn(),
  geminiChat: vi.fn(),
  preferences: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/src/lib/db/client", () => ({
  prisma: {
    researchSource: { findMany: mocks.sources },
    researchSection: { findMany: async () => [] },
    chatSession: {
      findFirst: async ({ select }: { select: { messages: { take?: number } } }) => {
        const thread = mocks.thread();
        const take = select.messages.take;
        return { id: "chat", messages: take ? thread.slice(-take).reverse() : thread };
      },
      update: mocks.saveQuestion,
    },
    chatMessage: { create: mocks.saveReply, findMany: async () => mocks.thread() },
    chatReplyFlag: { findMany: async () => [], findFirst: async () => null },
  },
}));
vi.mock("@/src/server/guards/require-api-user", () => ({
  requireApiUser: async () => ({
    ok: true,
    appUser: { id: "owner", timeZone: "UTC", displayName: "Sam" },
    finalizeResponse: (response: Response) => response,
  }),
}));
vi.mock("@/src/server/guards/rate-limit", () => ({
  checkRateLimit: async () => ({ ok: true }), rateLimits: { chat: {} }, retryAfterSeconds: vi.fn(),
}));
vi.mock("@/src/features/research/server/projects", () => ({
  readOwnedProject: async () => ({ id: "project", title: "Sleep and school", field: null, archivedAt: null, template: "IMRAD" }),
}));
vi.mock("@/src/features/settings/server/read", () => ({ readPreferences: mocks.preferences }));
vi.mock("@/src/features/usage/server/period", () => ({
  sweepExpiredReservations: vi.fn(),
  openPeriod: mocks.period,
  reserveCreditsWithEntry: mocks.reserve,
  settleReservation: mocks.settle,
  releaseReservation: mocks.release,
  readUsageSnapshot: async () => ({}),
}));
vi.mock("@/src/features/usage/server/gemini-day", () => ({
  readGoogleAi: mocks.googleAi,
  isGeminiUsedUp: async () => (await mocks.googleAi()).left === 0,
}));
vi.mock("@/src/lib/ai/gemini/client", () => ({
  isGeminiConfigured: mocks.geminiConfigured, geminiChatModel: "gemini-test",
}));
vi.mock("@/src/lib/ai/gemini/chat", () => ({ streamGeminiStudyPartnerReply: mocks.geminiChat }));
vi.mock("@/src/lib/ai/providers/index", async (importActual) => ({
  ...(await importActual<typeof import("@/src/lib/ai/providers/index")>()),
  getGroqProvider: mocks.groq,
  getOpenRouterProvider: mocks.openRouter,
}));

import { POST } from "@/app/api/research/messages/route";
import { POST as QUOTE } from "@/app/api/research/messages/quote/route";
import { continueResearchReply, storeResearchReply } from "@/src/features/research/domain/chat-reply";
import { rankChatSources } from "@/src/features/research/domain/chat-source-selection";
import { buildResearchChatContext, NOT_SENT_HEADER } from "@/src/features/research/server/research-chat";
import { promptCharBudget } from "@/src/lib/ai/token-budget";

const TOO_LARGE = "This question needs more of your papers than the AI can read at once. Ask about fewer papers, or try again later.";
const GROQ_ROOM = promptCharBudget(8_000);

const TOPICS = [
  "sleep duration", "teacher workload", "screen time", "school lunches", "class size", "peer tutoring",
  "homework load", "reading habits", "campus noise", "bullying rates", "library hours", "exam anxiety",
];
const fill = (word: string, chars: number) => `${word} `.repeat(Math.ceil(chars / (word.length + 1))).slice(0, chars - 1) + ".";

/** About 2,100 characters rendered: the median of the cards in real projects. */
function row(i: number) {
  return {
    id: `s${i}`, title: `Study of ${TOPICS[i]} number ${i}`, authors: [{ family: `Author${i}`, given: "A" }],
    year: 2010 + i, publication: "Journal", access: ResearchSourceAccess.FULL_TEXT, state: ResearchSourceState.READ,
    cardPartialRead: false, position: i,
    sourceCard: {
      objective: `Whether ${TOPICS[i]} matters.`,
      method: { design: "Survey", sample: "200 students", instrument: "", setting: "", yearOfData: "" },
      findings: Array.from({ length: 5 }, (_, n) => ({ id: `f${i}-${n}`, claim: fill(`result${i}x${n}`, 360), pageRef: "p. 1" })),
      limitations: [], relevanceToQuestion: "",
    },
  };
}

const question = (id: string, content: string) => ({ id, role: "USER", content });
const reply = (id: string, content: string, researchSourceIds: string[] = []) => ({ id, role: "ASSISTANT", content, researchSourceIds });
/** Six exchanges, which trim to the history's 6,000-character limit. */
const longThread = (replyChars = 1_700) => Array.from({ length: 6 }, (_, i) => [
  question(`q${i}`, "Compare all my sources on sleep duration"),
  reply(`a${i}`, `Sleep fell [S1]. ${fill("earlier", replyChars)}`, ["s11"]),
]).flat();

function provider(id: AiProvider, label: string, maxRequestTokens: number | null) {
  return {
    id, label, apiKey: "fixture", endpoint: `https://${label.toLowerCase()}.invalid/chat`,
    model: `${label}-chat`, structuredModel: `${label}-json`, maxRequestTokens, headers: {}, extraBody: {},
  };
}
const openRouter = () => provider(AiProvider.OPENROUTER, "OpenRouter", null);

const fetchMock = vi.fn();
const streamed = (content: string, finish_reason: string) => new Response([
  { choices: [{ delta: { content }, finish_reason }] },
  { choices: [], usage: { prompt_tokens: 1000, completion_tokens: 100 } },
].map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") + "data: [DONE]\n\n");
type Sent = { host: string; system: string; history: string; chars: number };
/** Every request made: a reply is one call, and it carries the papers. */
const drafts = (): Sent[] => fetchMock.mock.calls
  .map(([url, init]) => ({ url: String(url), body: JSON.parse(String((init as RequestInit).body)) }))
  .map(({ url, body }) => ({
    host: new URL(url).host,
    system: body.messages[0].content,
    history: body.messages.slice(1).map((message: { content: string }) => message.content).join("\n"),
    chars: body.messages.reduce((total: number, message: { content: string }) => total + message.content.length, 0),
  }));

const send = (body: Record<string, unknown>) => POST(new NextRequest("http://localhost/api/research/messages", {
  method: "POST", body: JSON.stringify({ projectId: "project", sessionId: "chat", ...body }),
}));
const quote = () => QUOTE(new NextRequest("http://localhost/api/research/messages/quote", {
  method: "POST", body: JSON.stringify({ projectId: "project", sessionId: "chat", messageId: "a5", mode: "all" }),
}));
const events = async (response: Response) => (await response.text()).trim().split("\n").map((line) => JSON.parse(line));
const of = (all: { type: string }[], type: string) => all.find((event) => event.type === type) as Record<string, unknown> | undefined;

/** The cards in a prompt, by label, without the list of papers left out. */
function cards(system: string) {
  const [, ...parts] = system.split(NOT_SENT_HEADER)[0].split(/^=== \[S(\d+)\] ===\n/m);
  return Array.from({ length: parts.length / 2 }, (_, i) => ({ label: Number(parts[i * 2]), text: parts[i * 2 + 1].trim() }));
}

async function expectWholeCards(system: string, ids: string[]) {
  const full = cards((await buildResearchChatContext("owner", "project", "Sleep and school"))!.document.extractedText);
  const sent = cards(system);
  expect(sent.map((card) => card.label)).toEqual(ids.map((_, i) => i + 1));
  // A finding's label carries its paper's number in this request.
  expect(sent.map((card) => card.text)).toEqual(ids.map((id, i) =>
    full[Number(id.slice(1))].text.replace(/^\[S\d+\./gm, `[S${i + 1}.`)));
  expect(system).not.toContain("characters from the middle of this paper");
  const left = system.split(NOT_SENT_HEADER)[1] ?? "";
  for (let i = 0; i < 12; i += 1) {
    expect(left.includes(`number ${i}\n`) || left.endsWith(`number ${i}`)).toBe(!ids.includes(`s${i}`));
  }
}

/** The day's count, with this many requests left for an ordinary message. */
const googleAi = (left: number) => ({ used: 1, share: 5, left, leftForScans: left, opensAt: new Date("2099-01-01T08:00:00Z") });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.period.mockResolvedValue({ id: "period" });
  for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  mocks.sources.mockResolvedValue(Array.from({ length: 12 }, (_, i) => row(i)));
  mocks.thread.mockReturnValue(longThread());
  mocks.saveQuestion.mockResolvedValue({ id: "chat", title: "t", updatedAt: new Date() });
  mocks.saveReply.mockResolvedValue({ id: "new-reply" });
  mocks.googleAi.mockResolvedValue(googleAi(0));
  mocks.reserve.mockResolvedValue({ id: "entry" });
  mocks.settle.mockResolvedValue(true);
  mocks.release.mockResolvedValue(true);
  mocks.groq.mockReturnValue(provider(AiProvider.GROQ, "Groq", 8_000));
  mocks.openRouter.mockReturnValue(null);
  mocks.geminiConfigured.mockReturnValue(true);
  mocks.geminiChat.mockImplementation(async function* () { yield "From Gemini [S1]."; });
  mocks.preferences.mockResolvedValue({ preferredProvider: "GROQ" });
  fetchMock.mockImplementation(async () => streamed("Sleep fell [S2.1].", "stop"));
  vi.stubGlobal("fetch", fetchMock);
});

const ALL = Array.from({ length: 12 }, (_, i) => `s${i}`);
const WHOLE_PROJECT = "Which of my sources disagree?";

describe("1. a request too big for Groq", () => {
  it("goes to OpenRouter with all 12 papers, even when Groq is preferred", async () => {
    mocks.openRouter.mockReturnValue(openRouter());
    const all = await events(await send({ message: WHOLE_PROJECT }));

    expect(drafts().map((draft) => draft.host)).toEqual(["openrouter.invalid"]);
    expect(drafts()[0].chars).toBeGreaterThan(GROQ_ROOM);
    await expectWholeCards(drafts()[0].system, ALL);
    expect(of(all, "saved")).toMatchObject({ givenCount: 12, availableCount: 12 });
  });

  it("goes to Gemini when it still has requests today", async () => {
    mocks.googleAi.mockResolvedValue(googleAi(15));
    const all = await events(await send({ message: WHOLE_PROJECT }));
    expect(of(all, "meta")).toMatchObject({ provider: "GEMINI" });
    expect(of(all, "saved")).toMatchObject({ givenCount: 12 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("still goes to Groq when it fits", async () => {
    mocks.openRouter.mockReturnValue(openRouter());
    mocks.thread.mockReturnValue([]);
    await events(await send({ message: "Explain Author3 2013" }));
    expect(drafts().map((draft) => draft.host)).toEqual(["groq.invalid"]);
  });
});

describe("2. only Groq is left", () => {
  async function savedIds() {
    expect(mocks.saveReply).toHaveBeenCalledOnce();
    return mocks.saveReply.mock.calls[0][0].data.researchSourceIds as string[];
  }

  it("drops whole papers, keeps every label and card, and reports the real count", async () => {
    const all = await events(await send({ message: WHOLE_PROJECT }));
    const ids = await savedIds();

    expect(drafts()).toHaveLength(1);
    expect(drafts()[0].chars).toBeLessThanOrEqual(GROQ_ROOM);
    expect(ids.length).toBeGreaterThanOrEqual(4);
    expect(ids.length).toBeLessThan(12);
    // No topic word separates these papers, so ties keep project order.
    expect(ids).toEqual(ALL.slice(0, ids.length));
    await expectWholeCards(drafts()[0].system, ids);
    expect(of(all, "session")).toMatchObject({ sourceIds: ids });
    expect(of(all, "saved")).toMatchObject({ givenCount: ids.length, availableCount: 12 });
    // As many as fit: one more paper would have gone over.
    expect(drafts()[0].chars + 2_100).toBeGreaterThan(GROQ_ROOM);
  });

  it("answers the same way when Google's count can't be read, and says so in the log", async () => {
    mocks.googleAi.mockRejectedValueOnce(new Error("no answer"));
    const all = await events(await send({ message: WHOLE_PROJECT }));
    const ids = await savedIds();

    expect(drafts()).toHaveLength(1);
    expect(ids.length).toBeLessThan(12);
    await expectWholeCards(drafts()[0].system, ids);
    expect(of(all, "saved")).toMatchObject({ givenCount: ids.length, availableCount: 12 });
    expect(console.error).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("Google AI"), expect.objectContaining({ message: "no answer" }));
  });

  it("re-asking with all papers drops them the same way", async () => {
    const { credits } = await (await quote()).json();
    const all = await events(await send({ intent: "ask-all", messageId: "a5", quotedCredits: credits }));
    const ids = await savedIds();
    await expectWholeCards(drafts()[0].system, ids);
    // The question is about sleep duration: that paper leads, the rest tie.
    expect(ids).toContain("s0");
    expect(of(all, "saved")).toMatchObject({ givenCount: ids.length, availableCount: 12 });
  });

  it("keeps a named paper and the most relevant ones over earlier ones", async () => {
    await events(await send({ message: "Compare Author9 2019 with my sources on exam anxiety and library hours" }));
    const ids = await savedIds();
    expect(ids).toEqual(expect.arrayContaining(["s9", "s10", "s11"]));
    expect(ids).toEqual([...ids].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))));
    await expectWholeCards(drafts()[0].system, ids);
  });

  it("writes history citations for the papers that were sent", async () => {
    await events(await send({ message: WHOLE_PROJECT }));
    // Earlier replies cited s11, which was dropped: it must not become an [S#].
    expect(await savedIds()).not.toContain("s11");
    expect(drafts()[0].history).toContain("Sleep fell (Author11 2021).");
  });

  it("stores citations against the papers that were sent", async () => {
    await events(await send({ message: "Compare Author9 2019 with my sources on exam anxiety and library hours" }));
    const second = (await savedIds())[1];
    expect(mocks.saveReply.mock.calls[0][0].data.content).toContain(`[@${second}#f${second.slice(1)}-0]`);
  });

  it("drops papers when OpenRouter was tried first and was busy", async () => {
    mocks.openRouter.mockReturnValue(openRouter());
    const answer = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, init: RequestInit) =>
      url.includes("openrouter") ? Response.json({ error: { message: "busy" } }, { status: 429 }) : answer(url, init));
    const all = await events(await send({ message: WHOLE_PROJECT }));
    const ids = await savedIds();

    expect(drafts().map((draft) => draft.host)).toEqual(["openrouter.invalid", "groq.invalid"]);
    await expectWholeCards(drafts()[1].system, ids);
    expect(ids.length).toBeLessThan(12);
    // The page was told 12 when the stream opened, so it is told again.
    expect(of(all, "session")).toMatchObject({ sourceIds: ALL });
    expect(of(all, "meta")).toMatchObject({ provider: "GROQ", sourceIds: ids, sourceCount: ids.length });
    expect(of(all, "saved")).toMatchObject({ givenCount: ids.length, availableCount: 12 });
  });

  it("keeps the named paper when the student continues a cut-off reply", async () => {
    mocks.thread.mockReturnValue([
      question("q1", "Compare Author9 2019 with all my sources"),
      { ...reply("a1", storeResearchReply(`Sleep fell [S1]. ${fill("earlier", 8_000)}`, true)), researchSourceIds: ["s0", "s1", "s2", "s3", "s4", "s5", "s9"] },
    ]);
    await events(await send({ message: continueResearchReply }));
    const ids = await savedIds();
    expect(ids.length).toBeLessThan(7);
    expect(ids).toContain("s9");
  });

  it("saves an interrupted reply against the papers that were sent", async () => {
    fetchMock.mockImplementation(async () => streamed("Sleep fell [S2.1]. Then it", "length"));
    const all = await events(await send({ message: "Compare Author9 2019 with my sources on exam anxiety and library hours" }));
    const ids = await savedIds();
    expect(ids.length).toBeLessThan(12);
    expect(mocks.saveReply.mock.calls[0][0].data.content).toContain(`[@${ids[1]}#f${ids[1].slice(1)}-0]`);
    expect(of(all, "interrupted")).toMatchObject({ givenCount: ids.length, availableCount: 12 });
  });

  it("follows the papers sent when Gemini's day resets between the plan and the turn", async () => {
    // Used up when the turn is planned; a new day by the time it is metered.
    mocks.googleAi.mockResolvedValueOnce(googleAi(0))
      .mockResolvedValue(googleAi(14));
    const all = await events(await send({ message: WHOLE_PROJECT }));
    expect(of(all, "meta")).toMatchObject({ provider: "GEMINI", sourceIds: ALL });
    expect(await savedIds()).toEqual(ALL);
    expect(of(all, "saved")).toMatchObject({ givenCount: 12 });
  });

  it("ranks named papers first, then by relevance, then in project order", () => {
    const sources = ALL.map((id, i) => ({
      id, title: `Study of ${TOPICS[i]}`, firstAuthorFamily: `Author${i}`, year: 2010 + i, objective: "", findings: [], relevance: "",
    }));
    const ranked = rankChatSources({ question: "Does Author7 2017 agree on library hours and homework load?", sources });
    expect(ranked.named).toEqual(["s7"]);
    // Two title words match s10 and one matches s6; the rest tie.
    expect(ranked.others.slice(0, 4)).toEqual(["s10", "s6", "s0", "s1"]);
    expect(ranked.others).toHaveLength(11);
  });
});

describe("3. nobody can take the request", () => {
  const nothingHappened = () => {
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.reserve).not.toHaveBeenCalled();
    expect(mocks.saveQuestion).not.toHaveBeenCalled();
    expect(mocks.saveReply).not.toHaveBeenCalled();
  };

  it("says so, saves nothing and charges nothing, when not even one paper fits", async () => {
    mocks.thread.mockReturnValue(longThread(9_000));
    const response = await send({ message: `${WHOLE_PROJECT} ${fill("detail", 3_800)}` });
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ message: TOO_LARGE });
    nothingHappened();
  });

  it("says to try again, not that it's too large, when Google's count can't be read", async () => {
    mocks.thread.mockReturnValue(longThread(11_000));
    mocks.googleAi.mockRejectedValue(new Error("no answer"));
    const sent = await send({ message: `${WHOLE_PROJECT} ${fill("detail", 3_800)}` });
    const quoted = await quote();
    const asked = await send({ intent: "ask-all", messageId: "a5", quotedCredits: 500 });

    for (const response of [sent, quoted, asked]) {
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ message: "Thales is busy right now. Nothing was saved. Please come back in a little while." });
    }
    nothingHappened();
  });

  it("says so rather than dropping a paper the student named", async () => {
    const names = ALL.map((_, i) => `Author${i}`).join(", ");
    const response = await send({ message: `Compare ${names}` });
    expect(response.status).toBe(413);
    expect((await response.json()).message).toBe(TOO_LARGE);
    nothingHappened();
  });

  it("says so in the quote too", async () => {
    mocks.thread.mockReturnValue(longThread(11_000));
    const response = await quote();
    expect(response.status).toBe(413);
    expect((await response.json()).message).toBe(TOO_LARGE);
  });

  it("says so, charging nothing, when the only provider with room fails", async () => {
    mocks.openRouter.mockReturnValue(openRouter());
    mocks.thread.mockReturnValue(longThread(9_000));
    fetchMock.mockImplementation(async () => Response.json({ error: { message: "busy" } }, { status: 429 }));
    const all = await events(await send({ message: `${WHOLE_PROJECT} ${fill("detail", 3_800)}` }));
    expect(of(all, "error")).toMatchObject({ message: TOO_LARGE, clearReply: true });
    expect(drafts().map((draft) => draft.host)).toEqual(["openrouter.invalid"]);
    expect(mocks.saveReply).not.toHaveBeenCalled();
    expect(mocks.settle).not.toHaveBeenCalled();
    expect(mocks.release).toHaveBeenCalledOnce();
  });

  it("says Thales is busy when the request fitted", async () => {
    mocks.thread.mockReturnValue([]);
    fetchMock.mockImplementation(async () => Response.json({ error: { message: "busy" } }, { status: 429 }));
    const all = await events(await send({ message: "Explain Author3 2013" }));
    expect(of(all, "error")).toMatchObject({ message: "Thales is busy right now. Your question is saved. Please come back in a little while." });
  });
});

describe("4. the Ask again using all price", () => {
  const price = async () => (await (await quote()).json()).credits as number;

  it("is for the papers Groq will be sent, and is what the turn holds", async () => {
    const groqOnly = await price();
    mocks.openRouter.mockReturnValue(openRouter());
    expect(groqOnly).toBeLessThan(await price());

    mocks.openRouter.mockReturnValue(null);
    const response = await send({ intent: "ask-all", messageId: "a5", quotedCredits: groqOnly });
    expect(response.status).toBe(200);
    await response.text();
    expect(mocks.reserve.mock.calls[0][0]).toMatchObject({ estimatedCredits: groqOnly });
  });

  it("comes with how many papers it covers", async () => {
    const quoted = await (await quote()).json();
    expect(quoted).toMatchObject({ availableCount: 12 });
    expect(quoted.givenCount).toBeLessThan(12);
    await events(await send({ intent: "ask-all", messageId: "a5", quotedCredits: quoted.credits }));
    expect(mocks.saveReply.mock.calls[0][0].data.researchSourceIds).toHaveLength(quoted.givenCount);
  });

  it("is for every paper while Gemini has requests left", async () => {
    const atLimit = await price();
    mocks.googleAi.mockResolvedValue(googleAi(1));
    expect(await price()).toBeGreaterThan(atLimit);
  });

  const geminiBack = () => mocks.googleAi.mockResolvedValue(googleAi(1));
  const nothingMore = (given: number) =>
    `This reply already used every paper that fits right now (${given} of 12). Try again later, when all 12 can be sent.`;
  /** The reply was given what Groq alone can take, as a real one would have been. */
  async function replyGivenWhatGroqTakes() {
    const { givenCount } = await (await quote()).json();
    // Same thread, so the same history is sent: only what a5 records changes.
    mocks.thread.mockReturnValue(longThread().map((message) =>
      message.id === "a5" ? { ...message, researchSourceIds: ALL.slice(0, givenCount) } : message));
    return givenCount as number;
  }

  it("refuses when only Groq is left and the reply already got what Groq takes", async () => {
    const given = await replyGivenWhatGroqTakes();
    const response = await quote();
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ message: nothingMore(given) });
  });

  it("is still priced when Gemini is back and would send more than the reply got", async () => {
    const given = await replyGivenWhatGroqTakes();
    geminiBack();
    const response = await quote();
    expect(response.status).toBe(200);
    const quoted = await response.json();
    expect(quoted).toMatchObject({ givenCount: 12, availableCount: 12 });
    expect(quoted.givenCount).toBeGreaterThan(given);
    expect(quoted.credits).toBeGreaterThan(0);
  });

  it("refuses the send, charging and saving nothing, when providers changed after the quote", async () => {
    const given = await replyGivenWhatGroqTakes();
    geminiBack();
    const { credits } = await (await quote()).json();
    // Gemini ran out between the quote and the click.
    mocks.googleAi.mockResolvedValue(googleAi(0));

    const response = await send({ intent: "ask-all", messageId: "a5", quotedCredits: credits });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ message: nothingMore(given) });
    expect(mocks.reserve).not.toHaveBeenCalled();
    expect(mocks.saveQuestion).not.toHaveBeenCalled();
    expect(mocks.saveReply).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.geminiChat).not.toHaveBeenCalled();
  });
});
