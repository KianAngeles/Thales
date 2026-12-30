import { beforeEach, expect, it, vi } from "vitest";
import { scholarAccessLabel } from "@/src/features/research/domain/scholar-access";

const mocks = vi.hoisted(() => ({ discover: vi.fn(), rate: vi.fn(), sweep: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/src/features/research/server/scholar/discovery", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/src/features/research/server/scholar/discovery")>()),
  discoverScholarWorks: mocks.discover,
}));
vi.mock("@/src/features/research/server/scholar/cache", () => ({ sweepExpiredScholarCache: mocks.sweep }));
vi.mock("@/src/server/guards/rate-limit", () => ({
  rateLimits: { researchSearch: { scope: "research-search" } },
  checkRateLimit: mocks.rate,
  retryAfterSeconds: () => 12,
}));

import { searchScholarForProject } from "@/src/features/research/server/scholar/search-for-project";

const row = (key: string, doi: string | null = null) => ({ key, doi, title: key, provider: "openalex" });
const input = { userId: "u1", project: { id: "p1", field: "Biology" }, query: "  coral   reefs " };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.rate.mockResolvedValue({ ok: true });
  mocks.sweep.mockResolvedValue(undefined);
});

it("collapses duplicate keys", async () => {
  mocks.discover.mockResolvedValue({ results: [row("a"), row("a"), row("b")], pages: [], failed: [], unavailable: false });
  const out = await searchScholarForProject(input);
  expect(out.ok && out.results.map((r) => r.key)).toEqual(["a", "b"]);
});

it("collapses the same DOI from two providers", async () => {
  mocks.discover.mockResolvedValue({
    results: [row("openalex:1", "10.1/x"), row("crossref:1", "10.1/X"), row("c")], pages: [], failed: ["arxiv"], unavailable: false,
  });
  const out = await searchScholarForProject(input);
  expect(out).toMatchObject({ ok: true, failed: ["arxiv"] });
  expect(out.ok && out.results.map((r) => r.key)).toEqual(["openalex:1", "c"]);
});

it("passes a cleaned query, field and a first page of 10 to discovery", async () => {
  mocks.discover.mockResolvedValue({ results: [], pages: [], failed: [], unavailable: false });
  await searchScholarForProject({ ...input, fromYear: 2020 });
  expect(mocks.discover).toHaveBeenCalledWith(
    expect.objectContaining({ query: "coral reefs", provider: "auto", fromYear: 2020 }), "Biology", { limit: 10 });
});

it("passes on the keywords the search used", async () => {
  mocks.discover.mockResolvedValue({ results: [row("a")], pages: [], failed: [], unavailable: false, searchedFor: "coral reefs" });
  expect(await searchScholarForProject(input)).toMatchObject({ ok: true, searchedFor: "coral reefs" });
});

it("maps unavailable through", async () => {
  mocks.discover.mockResolvedValue({ results: [], pages: [], failed: [], unavailable: true });
  expect(await searchScholarForProject(input)).toEqual({ ok: false, reason: "unavailable" });
});

it("returns rate-limited with seconds and does not search", async () => {
  mocks.rate.mockResolvedValue({ ok: false });
  expect(await searchScholarForProject(input)).toEqual({ ok: false, reason: "rate-limited", retryAfterSeconds: 12 });
  expect(mocks.discover).not.toHaveBeenCalled();
});

it("words access the way the panel does", () => {
  const base = { isOpenAccess: false, pdfUrl: null, pdfReuseLicense: null, hasAbstract: false };
  expect(scholarAccessLabel({ ...base, pdfUrl: "https://x.org/a.pdf" })).toBe("Full text available");
  expect(scholarAccessLabel({ ...base, hasAbstract: true })).toBe("Abstract only");
  expect(scholarAccessLabel(base)).toBe("Metadata only");
});
