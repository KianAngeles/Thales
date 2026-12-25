import { NextRequest, NextResponse } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";
import { POST as search } from "@/app/api/research/search/route";
import { POST as importPaper } from "@/app/api/research/import/route";
import { issueScholarTicket, readScholarTicket } from "@/src/features/research/server/scholar/import-token";
import { matchScholarSource } from "@/src/features/research/server/scholar/dedup";
import { readUploadedDoi } from "@/src/features/research/server/scholar/upload-match";
import type { ScholarResult } from "@/src/features/research/domain/scholar";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(), limit: vi.fn(), project: vi.fn(), discover: vi.fn(), find: vi.fn(), existing: vi.fn(),
  insert: vi.fn(), attach: vi.fn(), sweep: vi.fn(), revalidate: vi.fn(), links: vi.fn(), attachText: vi.fn(), checkPmc: vi.fn(),
}));
vi.mock("@/src/lib/config/env", () => ({ env: { rateLimitHmacKey: "fixture-key" } }));
vi.mock("@/src/lib/db/client", () => ({ prisma: {} }));
vi.mock("@/src/server/guards/require-api-user", () => ({ requireApiUser: mocks.auth }));
vi.mock("@/src/server/guards/rate-limit", () => ({
  checkRateLimit: mocks.limit,
  rateLimits: { researchSearch: "search", researchImport: "import", researchPdfFetch: "pdf" },
  retryAfterSeconds: () => 10,
}));
vi.mock("@/src/features/research/server/projects", () => ({ readOwnedProject: mocks.project }));
vi.mock("@/src/features/research/server/scholar/discovery", async (original) => ({
  ...await original<typeof import("@/src/features/research/server/scholar/discovery")>(),
  discoverScholarWorks: mocks.discover,
  findScholarIdentifier: mocks.find,
}));
vi.mock("@/src/features/research/server/scholar/import-source", () => ({
  listScholarMatches: mocks.existing, existingScholarMatch: () => null,
  importScholarSource: mocks.insert, attachOpenAccessPdf: mocks.attach, attachEuropePmcText: mocks.attachText,
}));
vi.mock("@/src/features/research/server/scholar/cache", () => ({ sweepExpiredScholarCache: mocks.sweep }));
vi.mock("@/src/features/research/server/scholar/pdf-links", () => ({ findOpenAccessPdfLinks: mocks.links }));
vi.mock("@/src/features/research/server/scholar/europe-pmc", () => ({ checkEuropePmcOpenAccess: mocks.checkPmc }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));

const result: ScholarResult = {
  key: "crossref:10.7717/peerj.4375", externalId: "10.7717/peerj.4375", doi: "10.7717/peerj.4375",
  provider: "crossref", title: "A paper about open access", authors: [], year: 2018, publication: "PeerJ",
  type: "journal-article", abstract: "A useful abstract.", citedByCount: 7, isOpenAccess: false, pdfUrl: null,
  landingUrl: "https://doi.org/10.7717/peerj.4375",
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.auth.mockResolvedValue({ ok: true, appUser: { id: "owner" }, finalizeResponse: (value: Response) => value });
  mocks.limit.mockResolvedValue({ ok: true });
  mocks.project.mockResolvedValue({ id: "paper", field: "Education", archivedAt: null });
  mocks.existing.mockResolvedValue([]);
  mocks.discover.mockResolvedValue({ results: [result], failed: [], pages: [], unavailable: false });
  mocks.insert.mockResolvedValue({ status: "added", source: { id: "source", access: "ABSTRACT_ONLY" } });
  mocks.links.mockResolvedValue({ links: [], found: 0 });
});

function request(path: string, payload: object) {
  return new NextRequest("http://localhost/api/research/" + path, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
  });
}

it("checks the authenticated owner and rate limit before any provider search", async () => {
  mocks.auth.mockResolvedValueOnce({ ok: false, response: NextResponse.json({}, { status: 401 }) });
  const body = { projectId: "paper", query: "open access" };
  expect((await search(request("search", body))).status).toBe(401);
  expect(mocks.project).not.toHaveBeenCalled();
  mocks.project.mockResolvedValueOnce(null);
  expect((await search(request("search", body))).status).toBe(404);
  expect(mocks.project).toHaveBeenCalledWith("owner", "paper");
  mocks.limit.mockResolvedValueOnce({ ok: false });
  const limited = await search(request("search", body));
  expect(limited.status).toBe(429);
  expect(limited.headers.get("retry-after")).toBe("10");
  expect(mocks.discover).not.toHaveBeenCalled();
});

it("issues owner-scoped tickets and imports the signed metadata only", async () => {
  const response = await search(request("search", { projectId: "paper", query: "open access" }));
  const { results } = await response.json();
  const ticket = results[0].ticket;
  expect(readScholarTicket(ticket, "second-user", "paper")).toBeNull();
  expect(readScholarTicket(ticket, "owner", "other-project")).toBeNull();
  expect(readScholarTicket("tampered." + ticket.split(".")[1], "owner", "paper")).toBeNull();

  const add = await importPaper(request("import", {
    projectId: "paper", ticket, title: "Spoofed data", pdfUrl: "https://example.org/ignored.pdf",
  }));
  expect(add.status).toBe(201);
  expect(mocks.insert).toHaveBeenCalledWith("owner", "paper", result, false);
  expect(mocks.attach).not.toHaveBeenCalled();
  expect(mocks.revalidate).toHaveBeenCalledWith("/research/paper");
});

it("tries the ranked PDF links after adding and reports a saved PDF without a warning", async () => {
  const pdf = { ...result, isOpenAccess: true, pdfUrl: "https://example.org/paper.pdf" };
  const links = [{ url: "https://europepmc.org/x.pdf", license: null, repository: true }];
  mocks.links.mockResolvedValueOnce({ links, found: 2 });
  mocks.attach.mockResolvedValueOnce({ saved: true, host: "europepmc.org", message: null });
  const response = await importPaper(request("import", {
    projectId: "paper", ticket: issueScholarTicket("owner", "paper", pdf)!, fetchPdf: true,
  }));
  expect(response.status).toBe(201);
  expect((await response.json()).warning).toBeNull();
  expect(mocks.links).toHaveBeenCalledWith(pdf);
  expect(mocks.attach).toHaveBeenCalledWith("owner", "paper", "source", pdf, links);
});

it("saves Europe PMC full text first for an open access PMCID paper, without a warning", async () => {
  const links = [{ url: "https://example.org/paper.pdf", license: null, repository: false }];
  mocks.links.mockResolvedValueOnce({ links, found: 1, pmcid: "PMC3270392" });
  mocks.checkPmc.mockResolvedValueOnce({ pmcid: "PMC3270392", license: "cc by" });
  mocks.attachText.mockResolvedValueOnce({ saved: true });
  const response = await importPaper(request("import", {
    projectId: "paper", ticket: issueScholarTicket("owner", "paper", result)!, fetchPdf: true,
  }));
  expect((await response.json()).warning).toBeNull();
  expect(mocks.attachText).toHaveBeenCalledWith("owner", "paper", "source", result, "PMC3270392");
  expect(mocks.attach).not.toHaveBeenCalled();
});

it("says the licence stopped the copy when links were found but none may be stored", async () => {
  mocks.links.mockResolvedValueOnce({ links: [], found: 1 });
  const response = await importPaper(request("import", {
    projectId: "paper", ticket: issueScholarTicket("owner", "paper", result)!, fetchPdf: true,
  }));
  expect((await response.json()).warning).toBe("Added: abstract only. Its licence doesn't let Thales keep a copy.");
  expect(mocks.limit).not.toHaveBeenCalledWith("pdf", "owner");
  expect(mocks.attach).not.toHaveBeenCalled();
});

it("keeps today's warning when the result offers no PDF at all", async () => {
  mocks.links.mockResolvedValueOnce({ links: [], found: 0 });
  const response = await importPaper(request("import", {
    projectId: "paper", ticket: issueScholarTicket("owner", "paper", result)!, fetchPdf: true,
  }));
  expect((await response.json()).warning)
    .toBe("This result does not offer a PDF that Thales can store automatically. You can upload a copy.");
  expect(mocks.attach).not.toHaveBeenCalled();
});

it("marks a result fetchable when any of its PDF links may be stored", async () => {
  mocks.discover.mockResolvedValueOnce({ results: [{ ...result, pdfUrl: "https://arxiv.org/pdf/2101.00001",
    pdfLinks: [{ url: "https://europepmc.org/x.pdf", license: "cc-by", repository: true }] }], failed: [], pages: [], unavailable: false });
  const { results } = await (await search(request("search", { projectId: "paper", query: "open access" }))).json();
  expect(results[0]).toMatchObject({ pdfAvailable: true, canFetchPdf: true });
});

it("keeps the source when a PDF fails and charges the separate PDF limit", async () => {
  const pdf = { ...result, isOpenAccess: true, pdfUrl: "https://example.org/paper.pdf" };
  mocks.links.mockResolvedValueOnce({ links: [{ url: pdf.pdfUrl, license: null, repository: false }], found: 1 });
  mocks.attach.mockRejectedValueOnce(new Error("network"));
  const response = await importPaper(request("import", {
    projectId: "paper", ticket: issueScholarTicket("owner", "paper", pdf)!, fetchPdf: true,
  }));
  expect(response.status).toBe(201);
  expect((await response.json()).warning).toContain("You can still upload a copy");
  expect(mocks.limit).toHaveBeenCalledWith("pdf", "owner");
});

it("reports an unknown DOI for manual entry and keeps a provider outage distinct", async () => {
  const payload = { projectId: "paper", intent: "identifier", identifier: "10.1234/missing" };
  mocks.find.mockResolvedValueOnce({ kind: "missing", identifier: payload.identifier });
  expect((await (await search(request("search", payload))).json()).missing).toBe(payload.identifier);
  mocks.find.mockResolvedValueOnce({ kind: "unavailable" });
  expect((await search(request("search", payload))).status).toBe(503);
});

it("refuses exact matches and treats title matches as suggestions across access tiers", () => {
  const metadata = { id: "one", doi: "HTTPS://doi.org/10.7717/PEERJ.4375", title: "Another title", year: 2018, access: "METADATA_ONLY" };
  const abstract = { id: "two", doi: null, title: "A paper about open access", year: 2019, access: "ABSTRACT_ONLY" };
  const full = { id: "three", doi: null, externalSource: "crossref", externalId: result.externalId, title: "Original title", year: 2018, access: "FULL_TEXT" };
  const identity = { ...result, externalSource: result.provider };
  expect(matchScholarSource(identity, [abstract, metadata, full])?.kind).toBe("doi");
  expect(matchScholarSource(identity, [abstract, full])?.kind).toBe("external");
  expect(matchScholarSource(identity, [abstract])?.kind).toBe("similar");
  expect(matchScholarSource(identity, [{ ...abstract, year: 2020 }])).toBeNull();
  expect(readUploadedDoi("Title\nDOI: 10.7717/PeerJ.4375.")).toBe(result.doi);
  expect(readUploadedDoi("DOI: 10.7717/PeerJ.4375\nhttps://doi.org/10.1234/another")).toBeNull();
});

it("sends the searched words only when the search has them", async () => {
  const ask = async () => (await search(request("search", { projectId: "paper", query: "open access" }))).json();
  expect(await ask()).not.toHaveProperty("searchedFor");
  mocks.discover.mockResolvedValueOnce({ results: [result], failed: [], pages: [], unavailable: false, searchedFor: "open access" });
  expect(await ask()).toHaveProperty("searchedFor", "open access");
});
