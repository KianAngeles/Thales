import { NextRequest, NextResponse } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/research/chat-papers/import/route";
import { storeResearchCard } from "@/src/features/research/domain/chat-reply";
import type { ScholarResult } from "@/src/features/research/domain/scholar";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(), limit: vi.fn(), project: vi.fn(), message: vi.fn(), insert: vi.fn(), revalidate: vi.fn(), attach: vi.fn(), links: vi.fn(),
  attachText: vi.fn(), checkPmc: vi.fn(), addLibrary: vi.fn(),
}));
vi.mock("@/src/lib/config/env", () => ({ env: { rateLimitHmacKey: "fixture-key" } }));
vi.mock("@/src/lib/db/client", () => ({ prisma: { chatMessage: { findFirst: mocks.message } } }));
vi.mock("@/src/server/guards/require-api-user", () => ({ requireApiUser: mocks.auth }));
vi.mock("@/src/server/guards/rate-limit", () => ({
  checkRateLimit: mocks.limit,
  rateLimits: { researchImport: "import", researchPdfFetch: "pdf" },
  retryAfterSeconds: () => 10,
}));
vi.mock("@/src/features/research/server/projects", () => ({ readOwnedProject: mocks.project }));
vi.mock("@/src/features/research/server/chat-search", () => ({ annotateResearchCards: vi.fn() }));
vi.mock("@/src/features/research/server/scholar/import-source", () => ({
  importScholarSource: mocks.insert, attachOpenAccessPdf: mocks.attach, attachEuropePmcText: mocks.attachText,
}));
vi.mock("@/src/features/research/server/scholar/europe-pmc", () => ({ checkEuropePmcOpenAccess: mocks.checkPmc }));
vi.mock("@/src/features/research/server/scholar/pdf-links", () => ({ findOpenAccessPdfLinks: mocks.links }));
vi.mock("@/src/features/research/server/add-library-source", () => ({ addLibrarySource: mocks.addLibrary }));
vi.mock("@/src/features/research/server/add-library-source", () => ({ addLibrarySource: mocks.addLibrary }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));

function paper(key: string, doi: string | null = null, title = "Paper " + key, extra: Partial<ScholarResult> = {}): ScholarResult {
  return {
    key, externalId: key, doi, provider: "crossref", title, authors: [], year: 2018, publication: "PeerJ",
    type: "journal-article", abstract: "An abstract.", citedByCount: 1, isOpenAccess: false, pdfUrl: null,
    landingUrl: null, ...extra,
  };
}

const withPdf = (key: string, pdfUrl = "https://journals.example.org/" + key + ".pdf", license?: string) =>
  paper(key, null, "Paper " + key, { pdfUrl, isOpenAccess: true, ...(license ? { pdfReuseLicense: license } : {}) });

function storeCard(results: ScholarResult[]) {
  return storeResearchCard({ kind: "papers", query: "q", filters: {}, results, pages: [], failedProviders: [] });
}

function request(body: object) {
  return new NextRequest("http://localhost/api/research/chat-papers/import", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
}

const base = { projectId: "paper", sessionId: "chat", messageId: "msg" };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.auth.mockResolvedValue({ ok: true, appUser: { id: "owner" }, finalizeResponse: (value: Response) => value });
  mocks.limit.mockResolvedValue({ ok: true });
  mocks.project.mockResolvedValue({ id: "paper", archivedAt: null });
  mocks.message.mockResolvedValue({ content: storeCard([paper("a"), paper("b")]) });
  mocks.insert.mockImplementation(async (_u: string, _p: string, result: ScholarResult) => ({
    status: "added", source: { id: "src-" + result.key, title: result.title },
  }));
  // Rows with a pdfUrl offer that one link; rows without offer none.
  mocks.links.mockImplementation(async (result: ScholarResult) => result.pdfUrl
    ? { links: [{ url: result.pdfUrl, license: result.pdfReuseLicense ?? null, repository: false }], found: 1 }
    : { links: [], found: 0 });
  mocks.attach.mockResolvedValue({ saved: true, host: "journals.example.org", message: null });
  mocks.checkPmc.mockResolvedValue(null);
  mocks.attachText.mockResolvedValue({ saved: true });
});

it("saves Europe PMC full text for an open access PMCID paper, without trying its PDF links", async () => {
  const row = withPdf("a", undefined, undefined);
  mocks.message.mockResolvedValue({ content: storeCard([{ ...row, pmcid: "PMC3270392" }]) });
  mocks.links.mockResolvedValueOnce({ links: [{ url: row.pdfUrl, license: null, repository: false }], found: 1, pmcid: "PMC3270392" });
  mocks.checkPmc.mockResolvedValueOnce({ pmcid: "PMC3270392", license: "cc by" });
  const { results } = await (await POST(request({ ...base, keys: ["a"] }))).json();
  expect(results[0]).toMatchObject({ status: "added", pdf: "text" });
  expect(mocks.attachText).toHaveBeenCalledWith("owner", "paper", "src-a", expect.objectContaining({ key: "a" }), "PMC3270392", "cc by");
  expect(mocks.attach).not.toHaveBeenCalled();
  expect(pdfLimitCalls()).toBe(1);
});

it("falls back to PDF links for a PMCID paper outside the open access subset", async () => {
  const row = withPdf("a");
  mocks.message.mockResolvedValue({ content: storeCard([row]) });
  mocks.links.mockResolvedValueOnce({ links: [{ url: row.pdfUrl, license: null, repository: false }], found: 1, pmcid: "PMC129381" });
  const { results } = await (await POST(request({ ...base, keys: ["a"] }))).json();
  expect(results[0].pdf).toBe("saved");
  expect(mocks.checkPmc).toHaveBeenCalledWith("PMC129381");
  expect(mocks.attachText).not.toHaveBeenCalled();
  expect(mocks.attach).toHaveBeenCalledTimes(1);
});

const pdfLimitCalls = () => mocks.limit.mock.calls.filter(([rule]) => rule === "pdf").length;

it("saves an allowed open-access PDF after adding, through the PDF fetch limit", async () => {
  const row = withPdf("a");
  mocks.message.mockResolvedValue({ content: storeCard([row]) });
  const { results } = await (await POST(request({ ...base, keys: ["a"] }))).json();
  expect(results).toEqual([{ key: "a", status: "added", sourceId: "src-a", title: "Paper a", pdf: "saved" }]);
  expect(mocks.attach).toHaveBeenCalledWith("owner", "paper", "src-a", expect.objectContaining({ key: "a", pdfUrl: row.pdfUrl }),
    [{ url: row.pdfUrl, license: null, repository: false }]);
  expect(mocks.limit).toHaveBeenCalledWith("pdf", "owner");
});

it("counts a PDF whose text could not be extracted as saved", async () => {
  mocks.message.mockResolvedValue({ content: storeCard([withPdf("a")]) });
  mocks.attach.mockResolvedValue({ saved: true, host: "a.example", message: "The PDF was saved, but its text could not be extracted." });
  const { results } = await (await POST(request({ ...base, keys: ["a"] }))).json();
  expect(results[0]).toMatchObject({ status: "added", pdf: "saved", noText: true });
});

it("skips a PDF no link's licence allows storing, and a result with no PDF link at all", async () => {
  mocks.message.mockResolvedValue({ content: storeCard([withPdf("a", "https://arxiv.org/pdf/2101.00001"), paper("b")]) });
  mocks.links.mockResolvedValueOnce({ links: [], found: 1 }).mockResolvedValueOnce({ links: [], found: 0 });
  const { results } = await (await POST(request({ ...base, keys: ["a", "b"] }))).json();
  expect(results.map((row: { pdf?: string }) => row.pdf)).toEqual(["not-allowed", "none"]);
  expect(results.map((row: { status: string }) => row.status)).toEqual(["added", "added"]);
  expect(mocks.attach).not.toHaveBeenCalled();
  expect(pdfLimitCalls()).toBe(0);
});

it("finds a PDF through Unpaywall for a row the search showed without one", async () => {
  mocks.links.mockResolvedValueOnce({ links: [{ url: "https://europepmc.org/x.pdf", license: null, repository: true }], found: 1 });
  const { results } = await (await POST(request({ ...base, keys: ["a"] }))).json();
  expect(results[0].pdf).toBe("saved");
  expect(mocks.links).toHaveBeenCalledWith(expect.objectContaining({ key: "a" }));
});

it("keeps the add when the PDF fetch throws or reports a problem", async () => {
  mocks.message.mockResolvedValue({ content: storeCard([withPdf("a"), withPdf("b")]) });
  mocks.attach
    .mockRejectedValueOnce(new Error("network down"))
    .mockResolvedValueOnce({ saved: false, message: "The publisher did not provide a downloadable PDF." });
  const response = await POST(request({ ...base, keys: ["a", "b"] }));
  expect(response.status).toBe(200);
  const { results } = await response.json();
  expect(results).toEqual([
    { key: "a", status: "added", sourceId: "src-a", title: "Paper a", pdf: "failed" },
    { key: "b", status: "added", sourceId: "src-b", title: "Paper b", pdf: "failed" },
  ]);
});

it("marks the rest limit once the PDF fetch limit is hit mid-batch, still adding them", async () => {
  mocks.message.mockResolvedValue({ content: storeCard([withPdf("a"), withPdf("b"), paper("c"), withPdf("d")]) });
  mocks.limit.mockImplementation(async (rule: string) => ({ ok: rule !== "pdf" || pdfLimitCalls() <= 1 }));
  const { results } = await (await POST(request({ ...base, keys: ["a", "b", "c", "d"] }))).json();
  expect(results.map((row: { status: string }) => row.status)).toEqual(["added", "added", "added", "added"]);
  expect(results.map((row: { pdf?: string }) => row.pdf)).toEqual(["saved", "limit", "none", "limit"]);
  expect(mocks.attach).toHaveBeenCalledTimes(1);
  expect(pdfLimitCalls()).toBe(2);
});

it("fetches the PDFs one after another", async () => {
  mocks.message.mockResolvedValue({ content: storeCard([withPdf("a"), withPdf("b")]) });
  let active = 0;
  let most = 0;
  mocks.attach.mockImplementation(async () => {
    active += 1;
    most = Math.max(most, active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active -= 1;
    return { saved: true, host: "x.example", message: null };
  });
  await POST(request({ ...base, keys: ["a", "b"] }));
  expect(most).toBe(1);
  expect(mocks.attach).toHaveBeenCalledTimes(2);
});

it("tries no PDF for a row that was not added", async () => {
  mocks.message.mockResolvedValue({ content: storeCard([withPdf("a")]) });
  mocks.insert.mockResolvedValue({ status: "duplicate", source: { id: "old", title: "Old" } });
  const { results } = await (await POST(request({ ...base, keys: ["a"] }))).json();
  expect(results[0]).toEqual({ key: "a", status: "already", sourceId: "old", title: "Old" });
  expect(mocks.attach).not.toHaveBeenCalled();
});

it("imports from a stored card with no ticket, however old", async () => {
  const response = await POST(request({ ...base, keys: ["a"] }));
  expect(response.status).toBe(200);
  expect((await response.json()).results).toEqual([
    { key: "a", status: "added", sourceId: "src-a", title: "Paper a", pdf: "none" },
  ]);
  expect(mocks.insert).toHaveBeenCalledWith("owner", "paper", expect.objectContaining({ key: "a" }), false);
  expect(mocks.limit).toHaveBeenCalledTimes(1);
  expect(mocks.revalidate).toHaveBeenCalledWith("/research/paper");
});

it("marks a key that is not in the card unknown and imports the rest", async () => {
  const { results } = await (await POST(request({ ...base, keys: ["zzz", "a"] }))).json();
  expect(results).toEqual([
    { key: "zzz", status: "unknown" },
    expect.objectContaining({ key: "a", status: "added" }),
  ]);
  expect(mocks.insert).toHaveBeenCalledTimes(1);
});

it("looks the message up inside the caller's project chat and 404s otherwise", async () => {
  mocks.message.mockResolvedValue(null);
  const response = await POST(request({ ...base, keys: ["a"] }));
  expect(response.status).toBe(404);
  expect((await response.json()).message).toBe("That result could not be found.");
  expect(mocks.insert).not.toHaveBeenCalled();
  const where = mocks.message.mock.calls[0][0].where;
  expect(where).toMatchObject({
    id: "msg", sessionId: "chat", role: "ASSISTANT",
    session: { id: "chat", userId: "owner", researchProjectId: "paper", researchProject: { userId: "owner" } },
  });
});

it("404s when the message is not a papers or no-sources card", async () => {
  mocks.message.mockResolvedValue({ content: "just some words" });
  expect((await POST(request({ ...base, keys: ["a"] }))).status).toBe(404);
  expect(mocks.insert).not.toHaveBeenCalled();
});

it("adds 5 of 10 at 45 sources, then cap, then not-tried, without throwing", async () => {
  const rows = Array.from({ length: 10 }, (_, i) => paper("k" + i));
  mocks.message.mockResolvedValue({ content: storeCard(rows) });
  let count = 45;
  mocks.insert.mockImplementation(async (_u: string, _p: string, result: ScholarResult) => {
    if (count >= 50) return { status: "cap" };
    count += 1;
    return { status: "added", source: { id: "src-" + result.key, title: result.title } };
  });
  const { results } = await (await POST(request({ ...base, keys: rows.map((row) => row.key) }))).json();
  const statuses = results.map((row: { status: string }) => row.status);
  expect(statuses).toEqual([...Array(5).fill("added"), "cap", ...Array(4).fill("not-tried")]);
  expect(mocks.insert).toHaveBeenCalledTimes(6);
});

it("reports a duplicate DOI as already, and imports a repeated key once", async () => {
  mocks.message.mockResolvedValue({ content: storeCard([paper("a", "10.1/x"), paper("b", "10.1/x")]) });
  mocks.insert
    .mockResolvedValueOnce({ status: "added", source: { id: "s1", title: "Paper a" } })
    .mockResolvedValueOnce({ status: "duplicate", source: { id: "s1", title: "Paper a" } });
  const { results } = await (await POST(request({ ...base, keys: ["a", "b", "a"] }))).json();
  expect(results.map((row: { status: string }) => row.status)).toEqual(["added", "already"]);
  expect(results[1]).toMatchObject({ sourceId: "s1", title: "Paper a" });
  expect(mocks.insert).toHaveBeenCalledTimes(2);
});

it("asks first on a similar title, and accepts only for keys that were ticked", async () => {
  mocks.insert.mockImplementation(async (_u: string, _p: string, result: ScholarResult, accept: boolean) =>
    accept
      ? { status: "added", source: { id: "n", title: result.title } }
      : { status: "similar", source: { id: "old", title: "Old" } });
  const first = await (await POST(request({ ...base, keys: ["a"] }))).json();
  expect(first.results[0]).toMatchObject({ key: "a", status: "similar", sourceId: "old" });
  const second = await (await POST(request({ ...base, keys: ["a"], acceptSimilar: ["a", "b"] }))).json();
  expect(second.results[0]).toMatchObject({ key: "a", status: "added" });
  expect(mocks.insert).toHaveBeenLastCalledWith("owner", "paper", expect.anything(), true);
  expect(second.results).toHaveLength(1);
});

it("fails one key without failing the request", async () => {
  mocks.insert.mockRejectedValueOnce(new Error("db down"));
  const response = await POST(request({ ...base, keys: ["a", "b"] }));
  expect(response.status).toBe(200);
  const { results } = await response.json();
  expect(results.map((row: { status: string }) => row.status)).toEqual(["failed", "added"]);
});

it("refuses an archived project with 409 and a missing one with 404", async () => {
  mocks.project.mockResolvedValueOnce({ id: "paper", archivedAt: new Date() });
  const archived = await POST(request({ ...base, keys: ["a"] }));
  expect(archived.status).toBe(409);
  expect((await archived.json()).message).toBe("Restore this project before adding sources.");
  mocks.project.mockResolvedValueOnce(null);
  expect((await POST(request({ ...base, keys: ["a"] }))).status).toBe(404);
  expect(mocks.insert).not.toHaveBeenCalled();
});

it("checks auth, content type, body and the rate limit", async () => {
  mocks.auth.mockResolvedValueOnce({ ok: false, response: NextResponse.json({}, { status: 401 }) });
  expect((await POST(request({ ...base, keys: ["a"] }))).status).toBe(401);
  expect((await POST(request({ ...base, keys: [] }))).status).toBe(400);
  expect((await POST(request({ ...base, keys: Array(26).fill("a") }))).status).toBe(400);
  const text = new NextRequest("http://localhost/x", { method: "POST", headers: { "content-type": "text/plain" }, body: "x" });
  expect((await POST(text)).status).toBe(415);
  mocks.limit.mockResolvedValueOnce({ ok: false });
  const limited = await POST(request({ ...base, keys: ["a"] }));
  expect(limited.status).toBe(429);
  expect(limited.headers.get("retry-after")).toBe("10");
  expect(mocks.insert).not.toHaveBeenCalled();
});

const noSources = (ids: string[] = ["d1", "d2"]) => storeResearchCard({
  kind: "no-sources", suggestQuery: "x", libraryMatches: ids.map((documentId) => ({ documentId, title: "Doc " + documentId })),
});

it("adds Library keys from a no-sources card, with no PDF fetch and one request limit", async () => {
  mocks.message.mockResolvedValue({ content: noSources() });
  mocks.addLibrary.mockImplementation(async (_u: string, _p: string, id: string) => ({ status: id === "d1" ? "added" : "merged", sourceId: "s-" + id }));
  const { results } = await (await POST(request({ ...base, keys: ["library:d1", "library:d2"] }))).json();
  expect(results).toEqual([
    { key: "library:d1", status: "added", sourceId: "s-d1", title: "Doc d1" },
    { key: "library:d2", status: "merged", sourceId: "s-d2", title: "Doc d2" },
  ]);
  expect(mocks.addLibrary).toHaveBeenCalledWith("owner", "paper", "d1");
  expect(mocks.insert).not.toHaveBeenCalled();
  expect(mocks.links).not.toHaveBeenCalled();
  expect(mocks.attach).not.toHaveBeenCalled();
  expect(mocks.limit).toHaveBeenCalledTimes(1);
});

it("refuses a library key that is not in the card, and any other key on a no-sources card", async () => {
  mocks.message.mockResolvedValue({ content: noSources(["d1"]) });
  const { results } = await (await POST(request({ ...base, keys: ["library:other", "a"] }))).json();
  expect(results).toEqual([{ key: "library:other", status: "unknown" }, { key: "a", status: "unknown" }]);
  expect(mocks.addLibrary).not.toHaveBeenCalled();
  expect(mocks.insert).not.toHaveBeenCalled();
});

it("takes library keys from a papers card too, and refuses ones not in its matches", async () => {
  mocks.message.mockResolvedValue({ content: storeResearchCard({
    kind: "papers", query: "q", filters: {}, results: [paper("a")], pages: [], failedProviders: [],
    libraryMatches: [{ documentId: "d1", title: "Doc d1" }],
  }) });
  mocks.addLibrary.mockResolvedValue({ status: "already", sourceId: "s1" });
  const { results } = await (await POST(request({ ...base, keys: ["library:d1", "library:zzz", "a"] }))).json();
  expect(results.map((row: { status: string }) => row.status)).toEqual(["already", "unknown", "added"]);
  expect(results[0]).toMatchObject({ sourceId: "s1", title: "Doc d1" });
});

it("stops at the cap for library keys: later keys are not-tried", async () => {
  mocks.message.mockResolvedValue({ content: noSources(["d1", "d2", "d3"]) });
  mocks.addLibrary
    .mockResolvedValueOnce({ status: "added", sourceId: "s1" })
    .mockResolvedValueOnce({ status: "cap" });
  const { results } = await (await POST(request({ ...base, keys: ["library:d1", "library:d2", "library:d3"] }))).json();
  expect(results.map((row: { status: string }) => row.status)).toEqual(["added", "cap", "not-tried"]);
  expect(mocks.addLibrary).toHaveBeenCalledTimes(2);
});

it("passes through still-reading and unknown, and fails one library key without failing the request", async () => {
  mocks.message.mockResolvedValue({ content: noSources(["d1", "d2", "d3"]) });
  mocks.addLibrary
    .mockResolvedValueOnce({ status: "still-reading" })
    .mockResolvedValueOnce({ status: "unknown" })
    .mockRejectedValueOnce(new Error("db down"));
  const response = await POST(request({ ...base, keys: ["library:d1", "library:d2", "library:d3"] }));
  expect(response.status).toBe(200);
  const { results } = await response.json();
  expect(results.map((row: { status: string }) => row.status)).toEqual(["still-reading", "unknown", "failed"]);
});

it("rate limits a library import with nothing saved", async () => {
  mocks.message.mockResolvedValue({ content: noSources() });
  mocks.limit.mockResolvedValueOnce({ ok: false });
  expect((await POST(request({ ...base, keys: ["library:d1"] }))).status).toBe(429);
  expect(mocks.addLibrary).not.toHaveBeenCalled();
});
