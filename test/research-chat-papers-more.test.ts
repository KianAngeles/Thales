import { NextRequest, NextResponse } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/research/chat-papers/more/route";
import { readResearchCard, storeResearchCard } from "@/src/features/research/domain/chat-reply";
import type { ScholarResult } from "@/src/features/research/domain/scholar";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(), project: vi.fn(), find: vi.fn(), update: vi.fn(), search: vi.fn(), libraryDois: vi.fn(),
}));
vi.mock("@/src/lib/config/env", () => ({ env: { rateLimitHmacKey: "fixture-key" } }));
vi.mock("@/src/lib/db/client", () => ({ prisma: { chatMessage: { findFirst: mocks.find, update: mocks.update } } }));
vi.mock("@/src/server/guards/require-api-user", () => ({ requireApiUser: mocks.auth }));
vi.mock("@/src/server/guards/rate-limit", () => ({ retryAfterSeconds: () => 10 }));
vi.mock("@/src/features/research/server/projects", () => ({ readOwnedProject: mocks.project }));
vi.mock("@/src/features/research/server/chat-search", () => ({
  annotateResearchCards: async (_u: string, _p: string, cards: unknown[]) => cards,
  readLibraryMatchDois: mocks.libraryDois,
}));
vi.mock("@/src/features/research/server/scholar/search-for-project", () => ({ searchScholarForProject: mocks.search }));

function paper(key: string, doi: string | null = null): ScholarResult {
  return {
    key, externalId: key, doi, provider: "openalex", title: "Paper " + key, authors: [], year: 2018, publication: "PeerJ",
    type: null, abstract: null, citedByCount: 1, isOpenAccess: false, pdfUrl: null, landingUrl: null,
  };
}
const many = (n: number, prefix = "r") => Array.from({ length: n }, (_, i) => paper(prefix + i));
function stored(results: ScholarResult[], pages: unknown[] = [{ provider: "openalex", limit: 15, cursor: "c1" }]) {
  return storeResearchCard({ kind: "papers", query: "sleep", filters: { fromYear: 2015, openAccessOnly: true }, results, pages, failedProviders: [] });
}
function request(body: object = {}) {
  return new NextRequest("http://localhost/api/research/chat-papers/more", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ projectId: "paper", sessionId: "chat", messageId: "msg", ...body }),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.auth.mockResolvedValue({ ok: true, appUser: { id: "owner" }, finalizeResponse: (value: Response) => value });
  mocks.project.mockResolvedValue({ id: "paper", field: "psychology", archivedAt: null });
  mocks.find.mockResolvedValue({ content: stored(many(10)) });
  mocks.search.mockResolvedValue({ ok: true, results: many(15, "n"), pages: [], failed: [] });
  mocks.libraryDois.mockResolvedValue(new Set());
});

it("never appends a paper already shown in the Library group", async () => {
  mocks.find.mockResolvedValue({ content: storeResearchCard({
    kind: "papers", query: "sleep", filters: {}, results: many(2), pages: [{ provider: "openalex", limit: 15, cursor: "c1" }],
    failedProviders: [], libraryMatches: [{ documentId: "d1", title: "Mine" }],
  }) });
  mocks.libraryDois.mockResolvedValue(new Set(["10.1/lib"]));
  mocks.search.mockResolvedValue({ ok: true, results: [paper("dup", "10.1/LIB"), paper("ok", "10.1/other")], pages: [], failed: [] });
  const { card } = await (await POST(request())).json();
  expect(card.results.map((row: { key: string }) => row.key)).toEqual(["r0", "r1", "ok"]);
  expect(mocks.libraryDois).toHaveBeenCalledWith("owner", [{ documentId: "d1", title: "Mine" }]);
});

it("compares DOIs after normalising, so a resolver-URL DOI still matches the Library group", async () => {
  mocks.find.mockResolvedValue({ content: storeResearchCard({
    kind: "papers", query: "sleep", filters: {}, results: many(1), pages: [{ provider: "openalex", limit: 15, cursor: "c1" }],
    failedProviders: [], libraryMatches: [{ documentId: "d1", title: "Mine" }],
  }) });
  mocks.libraryDois.mockResolvedValue(new Set(["10.1234/lib"]));
  mocks.search.mockResolvedValue({ ok: true, results: [paper("dup", "https://doi.org/10.1234/LIB"), paper("ok")], pages: [], failed: [] });
  const { card } = await (await POST(request())).json();
  expect(card.results.map((row: { key: string }) => row.key)).toEqual(["r0", "ok"]);
});

it("re-runs the stored query with the stored cursors, appends, and stores the card back", async () => {
  mocks.search.mockResolvedValue({ ok: true, results: [paper("r1"), paper("x", "10.1/A"), paper("y", "10.1/a"), paper("z")], pages: [{ provider: "openalex", limit: 15, cursor: "c2" }], failed: [] });
  const response = await POST(request());
  expect(response.status).toBe(200);
  const { card } = await response.json();
  expect(card.results.map((row: { key: string }) => row.key).slice(10)).toEqual(["x", "z"]);
  expect(mocks.search).toHaveBeenCalledWith(expect.objectContaining({
    userId: "owner", query: "sleep", fromYear: 2015, openAccessOnly: true,
    pages: [{ provider: "openalex", limit: 15, cursor: "c1" }],
  }));
  const saved = readResearchCard(mocks.update.mock.calls[0][0].data.content);
  expect(mocks.update.mock.calls[0][0].where).toMatchObject({ id: "msg" });
  expect(saved?.kind === "papers" && saved.results.length).toBe(12);
  expect(saved?.kind === "papers" && saved.pages).toEqual([{ provider: "openalex", limit: 15, cursor: "c2" }]);
});

it("stops at 25 rows and shrinks the cursor limits to fit", async () => {
  mocks.find.mockResolvedValue({ content: stored(many(22), [{ provider: "openalex", limit: 10, cursor: "a" }, { provider: "crossref", limit: 10, offset: 5 }]) });
  const { card } = await (await POST(request())).json();
  expect(card.results).toHaveLength(25);
  expect(mocks.search.mock.calls[0][0].pages).toEqual([{ provider: "openalex", limit: 3, cursor: "a" }]);
});

it("returns a full or page-less card unchanged without searching", async () => {
  mocks.find.mockResolvedValue({ content: stored(many(25)) });
  expect((await (await POST(request())).json()).card.results).toHaveLength(25);
  mocks.find.mockResolvedValue({ content: stored(many(10), []) });
  expect((await (await POST(request())).json()).card.results).toHaveLength(10);
  expect(mocks.search).not.toHaveBeenCalled();
  expect(mocks.update).not.toHaveBeenCalled();
});

it("refuses another user's message with 404 and never searches", async () => {
  mocks.find.mockResolvedValue(null);
  const response = await POST(request());
  expect(response.status).toBe(404);
  expect((await response.json()).message).toBe("That result could not be found.");
  expect(mocks.find.mock.calls[0][0].where).toMatchObject({
    id: "msg", sessionId: "chat", role: "ASSISTANT",
    session: { id: "chat", userId: "owner", researchProjectId: "paper", researchProject: { userId: "owner" } },
  });
  expect(mocks.search).not.toHaveBeenCalled();
});

it("404s a message that is not a papers card, 409s archived, 404s a missing project", async () => {
  mocks.find.mockResolvedValue({ content: "words" });
  expect((await POST(request())).status).toBe(404);
  mocks.project.mockResolvedValueOnce({ id: "paper", archivedAt: new Date() });
  const archived = await POST(request());
  expect(archived.status).toBe(409);
  expect((await archived.json()).message).toBe("Restore this project before adding sources.");
  mocks.project.mockResolvedValueOnce(null);
  expect((await POST(request())).status).toBe(404);
});

it("maps rate limited to 429 and unavailable to 503, storing nothing", async () => {
  mocks.search.mockResolvedValueOnce({ ok: false, reason: "rate-limited", retryAfterSeconds: 12 });
  const limited = await POST(request());
  expect(limited.status).toBe(429);
  expect(limited.headers.get("retry-after")).toBe("12");
  mocks.search.mockResolvedValueOnce({ ok: false, reason: "unavailable" });
  const down = await POST(request());
  expect(down.status).toBe(503);
  expect((await down.json()).message).toBe("The paper search is unavailable right now. Try again in a minute.");
  expect(mocks.update).not.toHaveBeenCalled();
});

it("checks auth, content type and body", async () => {
  mocks.auth.mockResolvedValueOnce({ ok: false, response: NextResponse.json({}, { status: 401 }) });
  expect((await POST(request())).status).toBe(401);
  expect((await POST(request({ messageId: "" }))).status).toBe(400);
  const text = new NextRequest("http://localhost/x", { method: "POST", headers: { "content-type": "text/plain" }, body: "x" });
  expect((await POST(text)).status).toBe(415);
});

it("keeps the searched words on the card and passes a page's keywords on when its limit is shrunk", async () => {
  mocks.find.mockResolvedValue({ content: storeResearchCard({
    kind: "papers", query: "how social media affects sleep", searchedFor: "social media sleep", filters: {}, results: many(22),
    pages: [{ provider: "openalex", limit: 10, cursor: "a", keywords: "social media sleep" }], failedProviders: [],
  }) });
  const { card } = await (await POST(request())).json();
  expect(mocks.search.mock.calls[0][0].pages).toEqual([{ provider: "openalex", limit: 3, cursor: "a", keywords: "social media sleep" }]);
  expect(card.searchedFor).toBe("social media sleep");
  expect(readResearchCard(mocks.update.mock.calls[0][0].data.content)).toMatchObject({ searchedFor: "social media sleep" });
});
