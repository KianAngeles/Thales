import { beforeEach, expect, it, vi } from "vitest";
import { isRepositoryPdfLink, rankPdfLinks } from "@/src/features/research/domain/scholar-pdf";
import type { ScholarResult } from "@/src/features/research/domain/scholar";

const mocks = vi.hoisted(() => ({
  env: { scholarContactEmail: "scholar@example.org" as string | undefined },
  fetchPdf: vi.fn(), upload: vi.fn(), sourceFind: vi.fn(), documentFind: vi.fn(), update: vi.fn(), info: vi.fn(),
}));
vi.mock("@/src/lib/config/env", () => ({ env: mocks.env }));
vi.mock("@/src/lib/logger", () => ({ createLogger: () => ({ info: mocks.info, warn: vi.fn(), error: vi.fn() }) }));
vi.mock("@/src/lib/db/client", () => ({
  prisma: {
    researchSource: { findFirst: mocks.sourceFind, updateMany: mocks.update },
    document: { findFirst: mocks.documentFind },
  },
}));
vi.mock("@/src/features/documents/server/uploads", () => ({ storePdfBytes: mocks.upload }));
vi.mock("@/src/features/research/server/scholar/pdf-fetch", async (original) => ({
  ...(await original<typeof import("@/src/features/research/server/scholar/pdf-fetch")>()),
  fetchScholarPdf: mocks.fetchPdf,
}));

const { findOpenAccessPdfLinks } = await import("@/src/features/research/server/scholar/pdf-links");
const { attachOpenAccessPdf } = await import("@/src/features/research/server/scholar/import-source");
const { ScholarPdfError } = await import("@/src/features/research/server/scholar/pdf-fetch");

const link = (url: string, extra: { license?: string | null; repository?: boolean } = {}): { url: string; license: string | null; repository: boolean } =>
  ({ url, license: "license" in extra ? (extra.license ?? null) : "cc-by", repository: extra.repository ?? false });

function paper(extra: Partial<ScholarResult> = {}): ScholarResult {
  return {
    key: "openalex:W1", provider: "openalex", externalId: "W1", doi: "10.1234/abc", title: "Sleep and memory",
    authors: [], year: 2020, publication: "J", type: "journal-article", abstract: "A.", citedByCount: 1,
    isOpenAccess: true, pdfUrl: null, landingUrl: null, ...extra,
  };
}

function unpaywall(locations: object[] | null, status = 200) {
  return new Response(JSON.stringify({ doi: "10.1234/abc", oa_locations: locations }), { status });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.env.scholarContactEmail = "scholar@example.org";
  vi.stubGlobal("fetch", vi.fn(async () => unpaywall([])));
});

it("puts repository copies ahead of publisher sites, keeping order otherwise", () => {
  const ranked = rankPdfLinks([
    link("https://www.cell.com/a/pdf"),
    link("https://europepmc.org/articles/PMC1/pdf"),
    link("https://www.sciencedirect.com/b.pdf"),
    link("https://pmc.ncbi.nlm.nih.gov/articles/PMC2/pdf/x.pdf"),
  ]);
  expect(ranked.links.map((item) => new URL(item.url).hostname)).toEqual([
    "europepmc.org", "pmc.ncbi.nlm.nih.gov", "www.cell.com",
    "www.sciencedirect.com",
  ]);
});

it("recognises repository hosts, flagged repositories and university repositories", () => {
  for (const url of [
    "https://europepmc.org/x.pdf", "https://www.ncbi.nlm.nih.gov/pmc/articles/PMC1/pdf/x.pdf",
    "https://arxiv.org/pdf/2101.00001", "https://dspace.mit.edu/bitstream/1/x.pdf",
    "https://eprints.whiterose.ac.uk/1/x.pdf", "https://orbi.uliege.be/bitstream/1/x.pdf",
  ]) expect(isRepositoryPdfLink(link(url)), url).toBe(true);
  expect(isRepositoryPdfLink(link("https://journals.example.org/x.pdf", { repository: true }))).toBe(true);
  expect(isRepositoryPdfLink(link("https://www.ncbi.nlm.nih.gov/books/x.pdf"))).toBe(false);
  expect(isRepositoryPdfLink(link("https://www.mdpi.com/x/pdf"))).toBe(false);
});

it("checks each link's own licence, dedupes, and keeps at most 4", () => {
  const ranked = rankPdfLinks([
    link("https://arxiv.org/pdf/2101.00001", { license: null }),
    link("https://arxiv.org/pdf/2101.00003", { license: "cc-by-nc" }),
    link("https://arxiv.org/pdf/2101.00002", { license: "cc-by" }),
    link("https://a.example/1.pdf"), link("https://a.example/1.pdf"),
    link("https://b.example/2.pdf"), link("https://c.example/3.pdf"), link("https://d.example/4.pdf"),
    link("not a url"), link("http://insecure.example/x.pdf"),
  ]);
  expect(ranked.links.map((item) => item.url)).toEqual([
    "https://arxiv.org/pdf/2101.00002", "https://a.example/1.pdf", "https://b.example/2.pdf", "https://c.example/3.pdf",
  ]);
  expect(ranked.found).toBe(9);
});

it("adds Unpaywall's locations by DOI with their own licence and host type", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(unpaywall([
    { url_for_pdf: "https://journal.example/x.pdf", license: "cc-by", host_type: "publisher" },
    { url_for_pdf: "https://repo.example.org/x.pdf", license: "cc-by", host_type: "repository" },
    { url_for_pdf: null, url: "https://landing.example/x", host_type: "repository" },
  ]));
  const found = await findOpenAccessPdfLinks(paper({ pdfUrl: "https://journal.example/x.pdf", pdfReuseLicense: "cc-by" }));
  expect(found.links.map((item) => item.url)).toEqual(["https://repo.example.org/x.pdf", "https://journal.example/x.pdf"]);
  const [url, init] = vi.mocked(fetch).mock.calls[0] as [URL, RequestInit];
  // Unpaywall takes the DOI as a path with its slash intact: /v2/10.1234/abc.
  expect(String(url)).toBe("https://api.unpaywall.org/v2/10.1234/abc?email=scholar%40example.org");
  expect(init).toMatchObject({ redirect: "error" });
});

it("orders the search's OpenAlex locations best first, then the others", async () => {
  const found = await findOpenAccessPdfLinks(paper({
    pdfUrl: "https://best.example/x.pdf",
    pdfLinks: [link("https://best.example/x.pdf"), link("https://other.example/x.pdf"), link("https://third.example/x.pdf")],
  }));
  expect(found.links.map((item) => item.url)).toEqual([
    "https://best.example/x.pdf", "https://other.example/x.pdf", "https://third.example/x.pdf",
  ]);
});

it("encodes DOI characters inside each path segment but keeps the slash", async () => {
  await findOpenAccessPdfLinks(paper({ doi: "10.1002/(sici)1097-4571(199806)49:8<693::aid-asi4>3.0.co;2-o" }));
  const [url] = vi.mocked(fetch).mock.calls[0] as [URL];
  expect(new URL(String(url)).pathname).toBe("/v2/10.1002/(sici)1097-4571(199806)49%3A8%3C693%3A%3Aaid-asi4%3E3.0.co%3B2-o");
});

it("skips Unpaywall without a contact email or a DOI, and survives an Unpaywall failure", async () => {
  mocks.env.scholarContactEmail = undefined;
  expect((await findOpenAccessPdfLinks(paper({ pdfUrl: "https://a.example/x.pdf", pdfReuseLicense: "cc-by" }))).links).toHaveLength(1);
  mocks.env.scholarContactEmail = "scholar@example.org";
  await findOpenAccessPdfLinks(paper({ doi: null }));
  expect(fetch).not.toHaveBeenCalled();
  vi.mocked(fetch).mockRejectedValueOnce(new Error("down"));
  expect((await findOpenAccessPdfLinks(paper({ pdfUrl: "https://a.example/x.pdf", pdfReuseLicense: "cc-by" }))).links).toHaveLength(1);
  vi.mocked(fetch).mockResolvedValueOnce(unpaywall(null, 404));
  expect(await findOpenAccessPdfLinks(paper())).toEqual({ links: [], found: 0, pmcid: null });
});

it("finds a PMCID from the search result first, else from Unpaywall's PMC location", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ oa_locations: [
    { url: "https://doi.org/10.1234/abc", url_for_pdf: null, host_type: "publisher" },
    { url: "https://www.ncbi.nlm.nih.gov/pmc/articles/PMC129381", url_for_pdf: null, pmh_id: "oai:pubmedcentral.nih.gov:129381", host_type: "repository" },
  ] }), { status: 200, headers: { "content-type": "application/json" } }));
  expect((await findOpenAccessPdfLinks(paper())).pmcid).toBe("PMC129381");
  vi.mocked(fetch).mockResolvedValueOnce(unpaywall(null, 404));
  expect((await findOpenAccessPdfLinks(paper({ pmcid: "PMC3270392" }))).pmcid).toBe("PMC3270392");
});

function storesFine() {
  mocks.upload.mockResolvedValue({ status: "success", documentId: "doc-1" });
  mocks.sourceFind
    .mockResolvedValueOnce({ abstract: "A.", documentId: null, document: null })
    .mockResolvedValueOnce(null);
  mocks.documentFind.mockResolvedValue({ extractionStatus: "READY" });
  mocks.update.mockResolvedValue({ count: 1 });
}

it("tries the next link when the first is refused, and stops at the first PDF that saves", async () => {
  storesFine();
  mocks.fetchPdf
    .mockRejectedValueOnce(new ScholarPdfError("The publisher did not provide a downloadable PDF."))
    .mockResolvedValueOnce(new TextEncoder().encode("%PDF-1.4"));
  const links = [link("https://refuses.example/x.pdf", { license: null }), link("https://works.example/x.pdf", { license: "cc-by" }), link("https://never.example/x.pdf")];
  const saved = await attachOpenAccessPdf("owner", "project", "source", paper(), links);
  expect(saved).toEqual({ saved: true, host: "works.example", message: null });
  expect(mocks.fetchPdf.mock.calls.map(([url, , license]) => [url, license])).toEqual([
    ["https://refuses.example/x.pdf", null], ["https://works.example/x.pdf", "cc-by"],
  ]);
  expect(mocks.upload).toHaveBeenCalledExactlyOnceWith({
    bytes: new TextEncoder().encode("%PDF-1.4"), fileName: "scholarly-paper.pdf", title: "Sleep and memory", origin: "RESEARCH_SOURCE",
  });
  // Host and reason go in the message text: the dev log drops context objects.
  expect(mocks.info).toHaveBeenCalledWith("open-access PDF link failed: refuses.example (try 1 of 3): The publisher did not provide a downloadable PDF.");
  expect(mocks.info).toHaveBeenCalledWith("open-access PDF saved: works.example (try 2 of 3)");
});

it("reports the last failure when every link fails, trying each once in order", async () => {
  mocks.fetchPdf
    .mockRejectedValueOnce(new ScholarPdfError("The publisher did not provide a downloadable PDF."))
    .mockRejectedValueOnce(new ScholarPdfError("The publisher's link returned a page rather than a PDF."));
  const saved = await attachOpenAccessPdf("owner", "project", "source", paper(), [link("https://a.example/x.pdf"), link("https://b.example/x.pdf")]);
  expect(saved).toEqual({ saved: false, message: "The publisher's link returned a page rather than a PDF." });
  expect(mocks.upload).not.toHaveBeenCalled();
});

it("counts a scanned PDF as saved and says its text could not be extracted", async () => {
  storesFine();
  mocks.documentFind.mockResolvedValue({ extractionStatus: "INSUFFICIENT" });
  mocks.fetchPdf.mockResolvedValueOnce(new TextEncoder().encode("%PDF-1.4"));
  const saved = await attachOpenAccessPdf("owner", "project", "source", paper(), [link("https://a.example/x.pdf")]);
  expect(saved).toEqual({ saved: true, host: "a.example", message: "The PDF was saved, but its text could not be extracted." });
});

it("stops at an upload or storage error instead of downloading more copies", async () => {
  mocks.fetchPdf.mockResolvedValue(new TextEncoder().encode("%PDF-1.4"));
  mocks.upload.mockResolvedValueOnce({ status: "error", message: "Too many uploads at once. Try again shortly." });
  const saved = await attachOpenAccessPdf("owner", "project", "source", paper(), [link("https://a.example/x.pdf"), link("https://b.example/x.pdf")]);
  expect(saved).toEqual({ saved: false, message: "Too many uploads at once. Try again shortly." });
  expect(mocks.fetchPdf).toHaveBeenCalledTimes(1);
});

it("stops when the student's storage is full, and says so", async () => {
  const message = "Your storage is full (100 MB). Delete a PDF you no longer need, then try again.";
  mocks.fetchPdf.mockResolvedValue(new TextEncoder().encode("%PDF-1.4"));
  mocks.upload.mockResolvedValue({ status: "error", message });
  const saved = await attachOpenAccessPdf("owner", "project", "source", paper(), [link("https://a.example/x.pdf"), link("https://b.example/x.pdf")]);
  expect(saved).toEqual({ saved: false, message });
  expect(mocks.fetchPdf).toHaveBeenCalledTimes(1);
});

it("moves on when a downloaded file is not a usable PDF", async () => {
  storesFine();
  mocks.fetchPdf.mockResolvedValue(new TextEncoder().encode("%PDF-1.4"));
  mocks.upload.mockReset();
  mocks.upload
    .mockResolvedValueOnce({ status: "invalid", fieldErrors: { file: "That file is not a readable PDF." } })
    .mockResolvedValueOnce({ status: "success", documentId: "doc-1" });
  const saved = await attachOpenAccessPdf("owner", "project", "source", paper(), [link("https://a.example/x.pdf"), link("https://b.example/x.pdf")]);
  expect(saved).toMatchObject({ saved: true, host: "b.example" });
});

it("shares one 30 second budget across a paper's links", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(0);
    mocks.fetchPdf.mockImplementation(async () => {
      vi.setSystemTime(Date.now() + 20_000);
      throw new ScholarPdfError("The PDF download timed out.");
    });
    const links = [link("https://a.example/x.pdf"), link("https://b.example/x.pdf"), link("https://c.example/x.pdf")];
    const saved = await attachOpenAccessPdf("owner", "project", "source", paper(), links);
    expect(saved).toEqual({ saved: false, message: "The PDF download timed out." });
    expect(mocks.fetchPdf.mock.calls.map((call) => call[3])).toEqual([12_000, 10_000]);
  } finally {
    vi.useRealTimers();
  }
});
