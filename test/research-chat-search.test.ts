import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findFlags: vi.fn(),
  findFirst: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  createMessage: vi.fn(),
  buildContext: vi.fn(),
  beginTurn: vi.fn(),
  readProject: vi.fn(),
  streamReply: vi.fn(),
  search: vi.fn(),
  matches: vi.fn(),
  needing: vi.fn(),
  configured: vi.fn(),
  count: vi.fn(),
  sections: vi.fn(),
  pick: vi.fn(),
  annotate: vi.fn(),
  candidates: vi.fn(),
  openings: vi.fn(),
  sourceRows: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/src/lib/db/client", () => ({
  prisma: {
    chatSession: { findFirst: mocks.findFirst, create: mocks.create, update: mocks.update },
    chatMessage: { create: mocks.createMessage },
    researchSource: { count: mocks.count, findMany: mocks.sourceRows },
    researchSection: { findMany: mocks.sections },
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
vi.mock("@/src/features/research/server/projects", () => ({ readOwnedProject: mocks.readProject }));
vi.mock("@/src/features/research/server/research-chat", () => ({ buildResearchChatContext: mocks.buildContext }));
vi.mock("@/src/features/study-partner/server/chain", () => ({
  isAnyChatProviderConfigured: mocks.configured,
  streamStudyPartnerReply: mocks.streamReply,
}));
vi.mock("@/src/features/settings/server/read", () => ({ readPreferences: async () => ({}) }));
vi.mock("@/src/features/usage/domain/estimates", () => ({ estimateChatTurn: vi.fn() }));
vi.mock("@/src/features/usage/server/meter", () => ({ beginMeteredTurn: mocks.beginTurn, isUsageLimitError: vi.fn() }));
vi.mock("@/src/features/research/server/scholar/search-for-project", () => ({ searchScholarForProject: mocks.search }));
vi.mock("@/src/features/research/server/scholar/import-source", async () => {
  const { matchScholarSource } = await import("@/src/features/research/server/scholar/dedup");
  return {
    listScholarMatches: mocks.matches,
    existingScholarMatch: (result: { doi: string | null; title: string; year: number | null; provider: string; externalId: string }, existing: never[]) =>
      matchScholarSource({ ...result, externalSource: result.provider }, existing),
  };
});
vi.mock("@/src/features/research/server/chat-section-card", () => ({ pickSourcesForSectionCard: mocks.pick, annotateSectionCards: mocks.annotate }));
vi.mock("@/src/features/research/server/library-candidates", async (importActual) => ({
  ...(await importActual<typeof import("@/src/features/research/server/library-candidates")>()),
  listLibraryCandidates: mocks.candidates, readLibraryDocuments: mocks.openings,
}));
vi.mock("@/src/features/research/server/sources", () => ({ listSourceIdsNeedingCards: mocks.needing }));

import { POST } from "@/app/api/research/messages/route";
import { readProjectResearchChat } from "@/src/features/research/server/chats";
import { readLibraryMatchDois } from "@/src/features/research/server/chat-search";
import { readResearchCard, storeAskAgainQuestion, storeResearchCard } from "@/src/features/research/domain/chat-reply";
import { replyFlagNotice } from "@/src/features/research/domain/reply-flags";

const project = "project-one";
const paper = (n: number, doi: string | null = null) => ({
  key: `k${n}`, provider: "openalex" as const, externalId: `W${n}`, doi, title: `Paper number ${n} about sleep`,
  authors: [{ family: "Doe", given: "J" }], year: 2020, publication: null, type: null, abstract: "Abstract",
  citedByCount: 1, isOpenAccess: false, pdfUrl: null, landingUrl: null,
});

const chapters = [
  { id: "ch1", title: "Introduction", parentId: null, slot: "introduction" },
  { id: "p-sig", title: "Significance of the Study", parentId: "ch1", slot: "significance" },
  { id: "p-bg", title: "Background of the Study", parentId: "ch1", slot: "background" },
];

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "info").mockImplementation(() => {});
  mocks.findFlags.mockResolvedValue([]);
  mocks.configured.mockReturnValue(true);
  mocks.readProject.mockResolvedValue({ id: project, title: "Sleep and memory", field: "psychology", researchQuestion: "Does sleep help memory?", archivedAt: null, template: "FIVE_CHAPTER" });
  mocks.sections.mockResolvedValue(chapters);
  mocks.pick.mockResolvedValue([]);
  mocks.annotate.mockImplementation(async (_u: string, _p: string, cards: unknown[]) => cards.map((card) => (card ? { ...(card as object), live: { state: "ready" } } : undefined)));
  mocks.buildContext.mockResolvedValue({ document: { notes: "", extractedText: "" }, sourceCount: 1, sourceIds: ["s1"], availableCount: 1, selection: { ids: ["s1"], mode: "all", reason: "small-project" }, notSent: [] });
  mocks.matches.mockResolvedValue([]);
  mocks.needing.mockResolvedValue([]);
  mocks.count.mockResolvedValue(0);
  mocks.candidates.mockResolvedValue([]);
  mocks.openings.mockResolvedValue(new Map());
  mocks.sourceRows.mockResolvedValue([]);
  mocks.search.mockResolvedValue({ ok: true, results: [paper(1), paper(2)], pages: [], failed: [] });
  mocks.create.mockImplementation(async () => ({ id: "chat-1", title: "t", updatedAt: new Date("2026-01-02"), _count: { messages: 2 } }));
  mocks.update.mockImplementation(async () => ({ id: "chat-1", title: "t", updatedAt: new Date("2026-01-03"), _count: { messages: 6 } }));
  mocks.streamReply.mockImplementation(async function* () { yield { type: "chunk", text: "Model reply" }; });
  mocks.beginTurn.mockResolvedValue({ run: (work: () => Promise<void>) => work(), settle: async () => ({}) });
});

function post(message: string, extra: Record<string, unknown> = {}) {
  return POST(new NextRequest("http://localhost/api/research/messages", {
    method: "POST",
    body: JSON.stringify({ projectId: project, message, ...extra }),
  }));
}
async function events(response: Response) {
  return (await response.text()).trim().split("\n").map((line) => JSON.parse(line));
}
function savedMessages() {
  return mocks.create.mock.lastCall![0].data.messages.create as { role: string; content: string; createdAt: Date }[];
}

it("stores a papers card for 'find papers on X' and never touches the provider", async () => {
  const response = await post("find papers on sleep and memory since 2018");
  expect(response.status).toBe(200);
  const [session, card, saved] = await events(response);
  expect(session).toMatchObject({ type: "session", sessionId: "chat-1", messageCount: 2 });
  expect(card.type).toBe("card");
  expect(card.card.results[0].projectMatch).toBeNull();
  expect(saved).toEqual({ type: "saved" });
  expect(mocks.search).toHaveBeenCalledWith(expect.objectContaining({ query: "sleep and memory", fromYear: 2018, userId: "owner" }));
  const [asked, answered] = savedMessages();
  expect(asked.role).toBe("USER");
  expect(answered.createdAt.getTime()).toBe(asked.createdAt.getTime() + 1);
  const stored = readResearchCard(answered.content);
  expect(stored).toMatchObject({ kind: "papers", query: "sleep and memory", filters: { fromYear: 2018 } });
  expect(JSON.stringify(stored)).not.toContain("projectMatch");
  expect(mocks.streamReply).not.toHaveBeenCalled();
  expect(mocks.beginTurn).not.toHaveBeenCalled();
});

it("treats explicit paper-search intent text as the query", async () => {
  const response = await post("sleep and memory", { intent: "paper-search" });
  expect((await events(response))[1].type).toBe("card");
  expect(mocks.search).toHaveBeenCalledWith(expect.objectContaining({ query: "sleep and memory" }));
  expect(mocks.streamReply).not.toHaveBeenCalled();
});

it("rejects explicit searches with too few or too many characters", async () => {
  for (const text of ["ab", "x".repeat(301)]) {
    const response = await post(text, { intent: "paper-search" });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ message: "Enter 3 to 300 characters to search." });
  }
  expect(mocks.search).not.toHaveBeenCalled();
});

it("continues an existing session with the right count, and 404s a foreign one", async () => {
  mocks.findFirst.mockResolvedValue({ id: "chat-1" });
  const [session] = await events(await post("find papers on sleep", { sessionId: "chat-1" }));
  expect(session).toMatchObject({ sessionId: "chat-1", messageCount: 6 });
  expect(mocks.update.mock.calls[0][0].data.messages.create).toHaveLength(2);
  mocks.findFirst.mockResolvedValue(null);
  expect((await post("find papers on sleep", { sessionId: "nope" })).status).toBe(404);
  expect(mocks.search).toHaveBeenCalledOnce();
});

it("answers with plain text when the search is unavailable or finds nothing", async () => {
  mocks.search.mockResolvedValueOnce({ ok: false, reason: "unavailable" });
  expect((await events(await post("find papers on sleep")))[1]).toEqual({
    type: "chunk",
    text: "The paper search is unavailable right now. Try again in a minute, or add a source by hand in Sources.",
  });
  mocks.search.mockResolvedValueOnce({ ok: true, results: [], pages: [], failed: [] });
  expect((await events(await post("find papers on zzzz")))[1]).toEqual({
    type: "chunk", text: 'I found nothing for "zzzz". Try fewer or broader words.',
  });
  expect(savedMessages()[1].content).toBe('I found nothing for "zzzz". Try fewer or broader words.');
});

it("returns 429 with retry-after and persists nothing when the search is rate limited", async () => {
  mocks.search.mockResolvedValue({ ok: false, reason: "rate-limited", retryAfterSeconds: 42 });
  const response = await post("find papers on sleep");
  expect(response.status).toBe(429);
  expect(response.headers.get("retry-after")).toBe("42");
  expect(mocks.create).not.toHaveBeenCalled();
  expect(mocks.update).not.toHaveBeenCalled();
  expect(mocks.createMessage).not.toHaveBeenCalled();
});

it("refuses to search or chat at zero sources in an archived project", async () => {
  mocks.readProject.mockResolvedValue({ id: project, title: "T", field: null, researchQuestion: null, archivedAt: new Date() });
  const searched = await post("find papers on sleep");
  expect(searched.status).toBe(409);
  expect(await searched.json()).toEqual({ message: "Restore this project before searching for sources." });
  mocks.buildContext.mockResolvedValue(null);
  const chatted = await post("explain my methodology");
  expect(chatted.status).toBe(409);
  expect(await chatted.json()).toEqual({ message: "Restore this project to keep chatting." });
  expect(mocks.create).not.toHaveBeenCalled();
});

it("answers a non-search message at zero sources with the no-sources card, without a model or an AI key", async () => {
  mocks.buildContext.mockResolvedValue(null);
  mocks.configured.mockReturnValue(false);
  const response = await post("explain my methodology");
  expect(response.status).toBe(200);
  const [, card] = await events(response);
  // The student's own words make the suggested search.
  expect(card).toEqual({ type: "card", card: { kind: "no-sources", suggestQuery: "explain my methodology", sourceCount: 0 } });
  expect(readResearchCard(savedMessages()[1].content)).toEqual({ kind: "no-sources", suggestQuery: "explain my methodology", sourceCount: 0 });
  expect(mocks.count).toHaveBeenCalledWith({ where: { userId: "owner", projectId: project } });
  expect(mocks.streamReply).not.toHaveBeenCalled();
  expect(mocks.beginTurn).not.toHaveBeenCalled();
});

it("tells the no-sources card how many sources exist when none can be read", async () => {
  mocks.buildContext.mockResolvedValue(null);
  mocks.count.mockResolvedValue(5);
  const [, card] = await events(await post("explain my methodology"));
  expect(card.card).toEqual({ kind: "no-sources", suggestQuery: "explain my methodology", sourceCount: 5 });
});

it("suggests the research question when the message is only question words", async () => {
  mocks.buildContext.mockResolvedValue(null);
  const [, card] = await events(await post("what is it?"));
  expect(card.card).toMatchObject({ kind: "no-sources", suggestQuery: "Does sleep help memory?" });
});

it("falls back to the plain card when live annotation fails after the exchange is saved", async () => {
  mocks.matches.mockRejectedValue(new Error("db down"));
  const response = await post("find papers on sleep");
  expect(response.status).toBe(200);
  const [, card, saved] = await events(response);
  expect(card.type).toBe("card");
  expect(card.card.kind).toBe("papers");
  expect(card.card.results.length).toBe(2);
  expect(saved).toEqual({ type: "saved" });
  expect(mocks.create).toHaveBeenCalledTimes(1);
});

it("suggests the title when there is no question, and still searches at zero sources", async () => {
  mocks.buildContext.mockResolvedValue(null);
  mocks.readProject.mockResolvedValue({ id: project, title: "Sleep and memory", field: null, researchQuestion: null, archivedAt: null });
  const [, card] = await events(await post("why?"));
  expect(card.card.suggestQuery).toBe("Sleep and memory");
  expect((await events(await post("find papers on sleep")))[1].card.kind).toBe("papers");
});

it("sends a stored card turn to the provider as fixed text, never its titles", async () => {
  mocks.findFirst.mockResolvedValue({
    id: "chat-1",
    messages: [
      { role: "ASSISTANT", content: storeResearchCard({ kind: "no-sources", suggestQuery: "q" }) },
      { role: "ASSISTANT", content: storeResearchCard({ kind: "papers", query: "q", filters: {}, results: [paper(1)], pages: [], failedProviders: [] }) },
      { role: "USER", content: "earlier" },
    ],
  });
  await (await post("Compare these", { sessionId: "chat-1" })).text();
  const history = mocks.streamReply.mock.calls[0][0].history;
  expect(history).toEqual([
    { role: "USER", content: "earlier" },
    { role: "ASSISTANT", content: "I showed a list of paper search results." },
    { role: "ASSISTANT", content: "I asked for papers to be added first." },
  ]);
});

it("annotates reloaded cards: same match with needsCard until its card exists", async () => {
  const card = { kind: "papers" as const, query: "q", filters: {}, results: [paper(1, "10.1234/a"), paper(2, "10.1234/b")], pages: [], failedProviders: [] };
  mocks.findFirst.mockResolvedValue({
    id: "chat-1", title: "t", messages: [
      { role: "ASSISTANT", content: storeResearchCard(card) },
      { role: "ASSISTANT", content: storeResearchCard(card) },
    ],
  });
  mocks.matches.mockResolvedValue([{ id: "src-1", title: "Other", doi: "10.1234/a", year: 2020, externalSource: null, externalId: null, access: "ABSTRACT_ONLY" }]);
  mocks.needing.mockResolvedValueOnce(["src-1"]);
  const thread = await readProjectResearchChat("owner", project, "chat-1");
  const rows = thread!.turns.map((turn) => (turn.card as { results: { projectMatch: unknown }[] }).results);
  // The stored access rides along, so the row says what the project holds.
  expect(rows[0][0].projectMatch).toEqual({ kind: "same", sourceId: "src-1", needsCard: true, access: "ABSTRACT_ONLY" });
  expect(rows[0][1].projectMatch).toBeNull();
  expect(mocks.matches).toHaveBeenCalledOnce();
  expect(mocks.needing).toHaveBeenCalledOnce();

  mocks.needing.mockResolvedValue([]);
  const later = await readProjectResearchChat("owner", project, "chat-1");
  expect((later!.turns[0].card as { results: { projectMatch: { needsCard: boolean } }[] }).results[0].projectMatch.needsCard).toBe(false);
});

it("answers a section request with a stored section card, no model and no usage", async () => {
  const response = await post("make the significance of the study");
  expect(response.status).toBe(200);
  const [session, card, saved] = await events(response);
  expect(session).toMatchObject({ type: "session", sessionId: "chat-1" });
  expect(card.type).toBe("card");
  expect(card.card).toMatchObject({ kind: "section", sectionId: "p-sig", live: { state: "ready" } });
  expect(saved).toEqual({ type: "saved" });
  expect(readResearchCard(savedMessages()[1].content)).toEqual({
    kind: "section", sectionId: "p-sig", candidateIds: [], missingPart: null, pickedSourceIds: [], format: null, outcome: null,
  });
  expect(mocks.sections).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: "owner", projectId: project } }));
  expect(mocks.pick).not.toHaveBeenCalled();
  expect(mocks.streamReply).not.toHaveBeenCalled();
  expect(mocks.beginTurn).not.toHaveBeenCalled();
});

it("picks the papers added from the papers card above, in an existing chat", async () => {
  mocks.findFirst.mockResolvedValue({ id: "chat-1" });
  mocks.pick.mockResolvedValue(["s1", "s2"]);
  await (await post("make the significance of the study", { sessionId: "chat-1" })).text();
  expect(mocks.pick).toHaveBeenCalledWith("owner", project, "chat-1", expect.any(Date));
  expect(readResearchCard((mocks.update.mock.lastCall![0].data.messages.create as { content: string }[])[1].content)).toMatchObject({ pickedSourceIds: ["s1", "s2"] });
});

it("stores the named format when exactly one part is known", async () => {
  mocks.sections.mockResolvedValue([
    ...chapters,
  ]);
  await (await post("make the significance of the study per beneficiary")).text();
  expect(readResearchCard(savedMessages()[1].content)).toMatchObject({ sectionId: "p-sig", format: "per-beneficiary" });
});

it("still gives the card with zero readable sources and no AI key", async () => {
  mocks.buildContext.mockResolvedValue(null);
  mocks.configured.mockReturnValue(false);
  const [, card] = await events(await post("write the significance of the study"));
  expect(card.card.kind).toBe("section");
  expect(mocks.streamReply).not.toHaveBeenCalled();
});

it("shows a chapter's parts to choose from and a missing part", async () => {
  await (await post("write my introduction")).text();
  expect(readResearchCard(savedMessages()[1].content)).toMatchObject({ sectionId: null, candidateIds: ["p-sig", "p-bg"], missingPart: null, format: null });
  mocks.sections.mockResolvedValue([chapters[0], chapters[2]]);
  await (await post("make the significance of the study")).text();
  expect(readResearchCard(savedMessages()[1].content)).toMatchObject({ sectionId: null, candidateIds: [], missingPart: { slot: "significance", chapterSlot: "introduction" } });
});

it("keeps the model path for a whole paper and for a section request with nothing usable", async () => {
  await (await post("write my whole paper")).text();
  await (await post("write chapter 2")).text();
  expect(mocks.streamReply).toHaveBeenCalledTimes(2);
  expect(mocks.pick).not.toHaveBeenCalled();
});

it("leaves write-handoff intent on its own path", async () => {
  const response = await post("make the significance of the study", { intent: "write-handoff" });
  expect(response.status).toBe(400);
  expect(mocks.sections).not.toHaveBeenCalled();
});

it("refuses a section request in an archived project", async () => {
  mocks.readProject.mockResolvedValue({ id: project, title: "T", field: null, researchQuestion: null, archivedAt: new Date(), template: "FIVE_CHAPTER" });
  const response = await post("make the significance of the study");
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ message: "Restore this project before writing." });
  expect(mocks.create).not.toHaveBeenCalled();
});

it("falls back to the stored section card when live annotation fails", async () => {
  mocks.annotate.mockRejectedValue(new Error("db down"));
  const [, card, saved] = await events(await post("make the significance of the study"));
  expect(card.card).toMatchObject({ kind: "section", sectionId: "p-sig" });
  expect(card.card.live).toBeUndefined();
  expect(saved).toEqual({ type: "saved" });
});

it("reads no sections for a plain question, which keeps the model path", async () => {
  await (await post("what does a good research question look like?")).text();
  expect(mocks.sections).not.toHaveBeenCalled();
  expect(mocks.streamReply).toHaveBeenCalledOnce();
});

// ---- Library matches on chat cards ----
const sleepPaper = {
  id: "doc-1", title: "Sleep and memory in students", createdAt: new Date("2026-01-01"),
  opening: "Sleep and memory in students\nAbstract\nWe study sleep and memory. doi: 10.1234/lib",
};
const libraryCard = (over: object = {}) => ({
  kind: "papers" as const, query: "sleep memory", filters: {}, results: [], pages: [], failedProviders: [],
  libraryMatches: [{ documentId: "doc-1", title: "Sleep and memory in students" }], ...over,
});

it("stores Library matches beside the web results", async () => {
  mocks.candidates.mockResolvedValue([sleepPaper]);
  const [, card] = await events(await post("find papers on sleep and memory"));
  expect(card.card.results.length).toBe(2);
  expect(card.card.libraryMatches).toEqual([{ documentId: "doc-1", title: "Sleep and memory in students" }]);
  expect(readResearchCard(savedMessages()[1].content)).toMatchObject({ libraryMatches: [{ documentId: "doc-1" }] });
  expect(savedMessages()[1].content).not.toContain("libraryLive");
});

it("drops a web row whose DOI is the Library match's DOI", async () => {
  mocks.candidates.mockResolvedValue([sleepPaper]);
  mocks.search.mockResolvedValue({ ok: true, results: [paper(1, "10.1234/LIB"), paper(2, "10.1234/other")], pages: [], failed: [] });
  const [, card] = await events(await post("find papers on sleep and memory"));
  expect(card.card.results.map((row: { key: string }) => row.key)).toEqual(["k2"]);
});

it("stores a Library-only card with the note when the search finds nothing or is unavailable", async () => {
  mocks.candidates.mockResolvedValue([sleepPaper]);
  mocks.search.mockResolvedValueOnce({ ok: true, results: [], pages: [], failed: [] });
  const [, none] = await events(await post("find papers on sleep and memory"));
  expect(none.type).toBe("card");
  expect(none.card).toMatchObject({
    kind: "papers", results: [], pages: [], note: 'I found nothing for "sleep and memory". Try fewer or broader words.',
    libraryMatches: [{ documentId: "doc-1" }],
  });
  mocks.search.mockResolvedValueOnce({ ok: false, reason: "unavailable" });
  const [, down] = await events(await post("find papers on sleep and memory"));
  expect(down.card).toMatchObject({
    results: [], note: "The paper search is unavailable right now. Try again in a minute, or add a source by hand in Sources.",
    libraryMatches: [{ documentId: "doc-1" }],
  });
});

it("keeps rate-limited as 429 even with Library matches, and survives a failed Library listing", async () => {
  mocks.candidates.mockResolvedValue([sleepPaper]);
  mocks.search.mockResolvedValue({ ok: false, reason: "rate-limited", retryAfterSeconds: 7 });
  const limited = await post("find papers on sleep and memory");
  expect(limited.status).toBe(429);
  expect(mocks.create).not.toHaveBeenCalled();
  mocks.search.mockResolvedValue({ ok: true, results: [paper(1)], pages: [], failed: [] });
  mocks.candidates.mockRejectedValue(new Error("db down"));
  const [, card] = await events(await post("find papers on sleep and memory"));
  expect(card.card.results.length).toBe(1);
  expect(card.card.libraryMatches).toBeUndefined();
});

it("stores at most 3 Library matches on the no-sources card", async () => {
  mocks.buildContext.mockResolvedValue(null);
  mocks.candidates.mockResolvedValue(Array.from({ length: 5 }, (_, i) => ({ ...sleepPaper, id: `doc-${i}`, title: `Sleep and memory study ${i}` })));
  const [, card] = await events(await post("sleep and memory"));
  expect(card.card.kind).toBe("no-sources");
  expect(card.card.libraryMatches).toHaveLength(3);
  expect((readResearchCard(savedMessages()[1].content) as { libraryMatches: unknown[] }).libraryMatches).toHaveLength(3);
});

it("annotates Library states: removed, in-project by document, in-project by DOI, addable", async () => {
  const matches = ["gone", "attached", "doi-owned", "doi-mergeable", "fresh"].map((id) => ({ documentId: id, title: id }));
  const stored = storeResearchCard(libraryCard({ libraryMatches: matches }));
  mocks.findFirst.mockResolvedValue({ id: "chat-1", title: "t", messages: [{ role: "ASSISTANT", content: stored }] });
  const at = new Date("2026-03-04T05:06:07.000Z");
  mocks.openings.mockResolvedValue(new Map([
    ["attached", { opening: "Abstract only", createdAt: at }],
    ["doi-owned", { opening: "doi: 10.1234/owned", createdAt: at }],
    ["doi-mergeable", { opening: "doi: 10.1234/merge", createdAt: at }],
    ["fresh", { opening: "doi: 10.1234/fresh", createdAt: at }],
  ]));
  mocks.sourceRows.mockResolvedValue([
    { id: "s-att", documentId: "attached", doi: null, origin: "UPLOAD", document: { extractionStatus: "READY" } },
    { id: "s-own", documentId: "other-doc", doi: "10.1234/owned", origin: "DISCOVERED", document: { extractionStatus: "READY" } },
    { id: "s-merge", documentId: null, doi: "10.1234/merge", origin: "DISCOVERED", document: null },
  ]);
  const thread = await readProjectResearchChat("owner", project, "chat-1");
  expect((thread!.turns[0].card as { libraryLive: unknown }).libraryLive).toEqual({
    gone: { state: "removed" },
    attached: { state: "in-project", sourceId: "s-att", addedAt: at.toISOString() },
    "doi-owned": { state: "in-project", sourceId: "s-own", addedAt: at.toISOString() },
    "doi-mergeable": { state: "addable", addedAt: at.toISOString() },
    fresh: { state: "addable", addedAt: at.toISOString() },
  });
  expect(mocks.openings).toHaveBeenCalledWith("owner", ["gone", "attached", "doi-owned", "doi-mergeable", "fresh"]);
});

it("annotates a no-sources card's matches and reads nothing extra without matches", async () => {
  mocks.findFirst.mockResolvedValue({ id: "chat-1", title: "t", messages: [
    { role: "ASSISTANT", content: storeResearchCard({ kind: "no-sources", suggestQuery: "q", libraryMatches: [{ documentId: "d", title: "T" }] }) },
    { role: "ASSISTANT", content: storeResearchCard({ kind: "no-sources", suggestQuery: "q" }) },
  ] });
  mocks.openings.mockResolvedValue(new Map([["d", { opening: "no doi", createdAt: new Date("2026-01-01T00:00:00.000Z") }]]));
  const thread = await readProjectResearchChat("owner", project, "chat-1");
  expect((thread!.turns[0].card as { libraryLive: unknown }).libraryLive).toEqual({ d: { state: "addable", addedAt: "2026-01-01T00:00:00.000Z" } });
  expect(thread!.turns[1].card).toEqual({ kind: "no-sources", suggestQuery: "q" });
  expect(mocks.openings).toHaveBeenCalledTimes(1);
});

it("starts the web search without waiting for the Library listing", async () => {
  let release!: (rows: unknown[]) => void;
  mocks.candidates.mockReturnValue(new Promise((resolve) => { release = resolve; }));
  const pending = post("find papers on sleep and memory");
  await vi.waitFor(() => expect(mocks.search).toHaveBeenCalled());
  release([sleepPaper]);
  const [, card] = await events(await pending);
  expect(card.card.libraryMatches).toEqual([{ documentId: "doc-1", title: "Sleep and memory in students" }]);
});

it("reads the header DOIs of a card's Library matches, ignoring reference-list DOIs", async () => {
  const at = new Date("2026-03-04T05:06:07.000Z");
  mocks.openings.mockResolvedValue(new Map([
    ["head", { opening: "Journal\ndoi: 10.1234/HEAD\nAbstract", createdAt: at }],
    ["refs", { opening: "Handout\n\n## References\ndoi: 10.1234/cited", createdAt: at }],
  ]));
  const dois = await readLibraryMatchDois("owner", [{ documentId: "head", title: "h" }, { documentId: "refs", title: "r" }]);
  expect([...dois]).toEqual(["10.1234/head"]);
  expect(mocks.openings).toHaveBeenCalledWith("owner", ["head", "refs"]);
});

it("reads no DOIs, and no documents, for a card with no Library matches", async () => {
  expect([...(await readLibraryMatchDois("owner", []))]).toEqual([]);
  expect(mocks.openings).not.toHaveBeenCalled();
});

it("sends a flagged reply as the exact notice, never the note, and strips the ask-again marker", async () => {
  mocks.findFirst.mockResolvedValue({
    id: "chat-1",
    messages: [
      { id: "m4", role: "USER", content: "later" },
      { id: "m3", role: "ASSISTANT", content: "Fine answer" },
      { id: "m2", role: "USER", content: storeAskAgainQuestion("Why sleep?", "WRONG_PAPER") },
      { id: "m1", role: "ASSISTANT", content: "Bad answer" },
    ],
  });
  mocks.findFlags.mockResolvedValue([{ messageId: "m1", reason: "WRONG_PAPER", note: "secret note" }]);
  await (await post("Next", { sessionId: "chat-1" })).text();
  const { history } = mocks.streamReply.mock.calls[0][0];
  expect(history).toEqual([
    { role: "ASSISTANT", content: replyFlagNotice("WRONG_PAPER") },
    { role: "USER", content: "Why sleep?" },
    { role: "ASSISTANT", content: "Fine answer" },
    { role: "USER", content: "later" },
  ]);
  expect(JSON.stringify(history)).not.toMatch(/secret note|ask-again/);
  expect(mocks.findFlags).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: "owner", messageId: { in: ["m1", "m3"] } } }));
});

it("stores on the card the words a keyword search used, and nothing when it used none", async () => {
  mocks.search.mockResolvedValueOnce({ ok: true, results: [paper(1)], pages: [], failed: [], searchedFor: "social media sleep" });
  await events(await post("find papers on how social media affects sleep"));
  expect(readResearchCard(savedMessages()[1].content)).toMatchObject({ kind: "papers", searchedFor: "social media sleep" });
  await events(await post("find papers on sleep and memory"));
  expect(readResearchCard(savedMessages()[1].content)).not.toHaveProperty("searchedFor");
  expect(savedMessages()[1].content).not.toContain("searchedFor");
});

it("leaves the searched words off a card with no web rows", async () => {
  mocks.candidates.mockResolvedValue([sleepPaper]);
  mocks.search.mockResolvedValue({ ok: true, results: [], pages: [], failed: [], searchedFor: "social media sleep" });
  await events(await post("find papers on sleep and memory"));
  const content = savedMessages()[1].content;
  expect(readResearchCard(content)).toMatchObject({ kind: "papers", results: [], libraryMatches: [{ documentId: sleepPaper.id }] });
  expect(content).not.toContain("searchedFor");
});
