import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ScholarResult } from "@/src/features/research/domain/scholar";

const mocks = vi.hoisted(() => ({
  links: vi.fn(), check: vi.fn(), fetchText: vi.fn(), attachPdf: vi.fn(), fetchPdf: vi.fn(),
  findDocument: vi.fn(), createDocument: vi.fn(), attachDocument: vi.fn(),
  sourceFind: vi.fn(), documentFind: vi.fn(), sourceUpdate: vi.fn(),
}));

vi.mock("@/src/lib/config/env", () => ({ env: { scholarContactEmail: "contact@example.test" } }));
vi.mock("@/src/lib/logger", () => ({ createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) }));
vi.mock("@/src/features/research/server/scholar/pdf-links", () => ({ findOpenAccessPdfLinks: mocks.links }));
vi.mock("@/src/features/research/server/scholar/pdf-fetch", () => ({
  fetchScholarPdf: mocks.fetchPdf, PDF_FETCH_TIMEOUT_MS: 12_000,
  ScholarPdfError: class extends Error {},
}));
vi.mock("@/src/features/research/server/scholar/europe-pmc", () => ({
  checkEuropePmcOpenAccess: mocks.check, fetchEuropePmcText: mocks.fetchText,
}));
vi.mock("@/src/features/documents/server/uploads", () => ({ createPdfDocumentFromUpload: vi.fn() }));
vi.mock("@/src/lib/db/client", () => ({
  prisma: {
    document: { findUnique: mocks.findDocument, create: mocks.createDocument, findFirst: mocks.documentFind },
    researchSource: { findFirst: mocks.sourceFind, updateMany: mocks.sourceUpdate },
  },
}));

const importSource = await import("@/src/features/research/server/scholar/import-source");
const { saveOpenAccessCopy } = await import("@/src/features/research/server/scholar/open-access-copy");

const row = {
  key: "k", provider: "openalex", externalId: "W1", doi: "10.3389/fneur.2012.00008", title: "How aging affects sleep",
  authors: [], year: 2012, publication: null, type: null, abstract: "An abstract.", citedByCount: null,
  isOpenAccess: true, pdfUrl: null, landingUrl: null, pmcid: "PMC3270392",
} satisfies ScholarResult;
const pdfLink = { url: "https://www.frontiersin.org/x/pdf", license: "cc-by", repository: false };
const text = "# How aging affects sleep\n\n## §1 Introduction\n\n" + "word ".repeat(800);

let slots: number;
const takeSlot = vi.fn(async () => slots-- > 0);

beforeEach(() => {
  vi.clearAllMocks();
  slots = 1;
  mocks.links.mockResolvedValue({ links: [pdfLink], found: 1, pmcid: "PMC3270392" });
  mocks.check.mockResolvedValue({ pmcid: "PMC3270392", license: "cc by" });
  mocks.fetchText.mockResolvedValue({ text, licenseUrl: "https://creativecommons.org/licenses/by/4.0/" });
  mocks.findDocument.mockResolvedValue(null);
  mocks.createDocument.mockResolvedValue({ id: "doc-text" });
  // attachScholarDocument's reads, then its update.
  mocks.sourceFind.mockResolvedValueOnce({ abstract: "An abstract.", documentId: null, document: null }).mockResolvedValueOnce(null);
  mocks.documentFind.mockResolvedValue({ extractionStatus: "READY" });
  mocks.sourceUpdate.mockResolvedValue({ count: 1 });
  mocks.fetchPdf.mockResolvedValue(new Uint8Array([37, 80, 68, 70, 45]));
});

describe("Europe PMC full text before PDF links", () => {
  it("gives a PMCID paper in the open access subset its full text without touching PDF links", async () => {
    const attachPdf = vi.spyOn(importSource, "attachOpenAccessPdf");
    await expect(saveOpenAccessCopy("user-1", "p1", "s1", row, takeSlot)).resolves.toEqual({ kind: "text" });
    expect(mocks.check).toHaveBeenCalledWith("PMC3270392");
    expect(mocks.fetchText).toHaveBeenCalledWith("PMC3270392");
    expect(mocks.fetchPdf).not.toHaveBeenCalled();
    expect(attachPdf).not.toHaveBeenCalled();
    expect(takeSlot).toHaveBeenCalledTimes(1);
  });

  it("stores the text as the source's full text the way an extracted PDF is stored, with no file", async () => {
    await saveOpenAccessCopy("user-1", "p1", "s1", row, takeSlot);
    const data = mocks.createDocument.mock.calls[0][0].data;
    expect(data).toMatchObject({
      userId: "user-1", title: "How aging affects sleep", origin: "RESEARCH_SOURCE", sourceType: "MANUAL",
      extractionStatus: "READY",
      originalFileName: "PMC3270392 (Europe PMC)",
    });
    expect(data.contentHash).toMatch(/^europepmc:[0-9a-f]{64}$/);
    // The text itself, with attribution and licence under the title.
    expect(data.extractedText).toBe(text.replace("\n\n", "\n\n_Full text from Europe PMC (PMC3270392). " +
      "Licence: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). " +
      "Converted to text; reference list and figures omitted._\n\n"));
    expect(data.extractionCharCount).toBe(data.extractedText.length);
    expect(data.storagePath ?? null).toBeNull();
    expect(mocks.sourceUpdate).toHaveBeenCalledWith({
      where: { id: "s1", userId: "user-1", projectId: "p1", documentId: null },
      data: { documentId: "doc-text", access: "FULL_TEXT" },
    });
  });

  it("names the authors in the credit, escaped, with the licence linked", async () => {
    const authored = { ...row, authors: [{ family: "Harand", given: "Caroline" }, { family: "Bertran_x", given: "F" }, { family: "Doidy", given: "F" }, { family: "Four", given: "A" }] };
    await saveOpenAccessCopy("user-1", "p1", "s1", authored, takeSlot);
    const credit = mocks.createDocument.mock.calls[0][0].data.extractedText.split("\n")[2];
    expect(credit).toBe("_Full text from Europe PMC (PMC3270392). By Caroline Harand, F Bertran\\_x, F Doidy et al. " +
      "Licence: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Converted to text; reference list and figures omitted._");
  });

  it("names the article's own licence, the one it links, not the search's", async () => {
    mocks.check.mockResolvedValueOnce({ pmcid: "PMC3270392", license: "cc0" });
    await saveOpenAccessCopy("user-1", "p1", "s1", row, takeSlot);
    const credit = mocks.createDocument.mock.calls[0][0].data.extractedText.split("\n")[2];
    expect(credit).toContain("Licence: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).");
  });

  it("names a CC0 article as CC0 even when the search said CC BY", async () => {
    mocks.fetchText.mockResolvedValueOnce({ text, licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/" });
    await saveOpenAccessCopy("user-1", "p1", "s1", row, takeSlot);
    const credit = mocks.createDocument.mock.calls[0][0].data.extractedText.split("\n")[2];
    expect(credit).toContain("Licence: [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).");
  });

  it("reuses the user's existing copy of the same text", async () => {
    mocks.findDocument.mockResolvedValueOnce({ id: "doc-old", extractionStatus: "READY" });
    await saveOpenAccessCopy("user-1", "p1", "s1", row, takeSlot);
    expect(mocks.createDocument).not.toHaveBeenCalled();
    expect(mocks.sourceUpdate.mock.calls[0][0].data.documentId).toBe("doc-old");
  });

  it("falls back to PDF links for a PMCID outside the open access subset", async () => {
    mocks.check.mockResolvedValueOnce(null);
    const attachPdf = vi.spyOn(importSource, "attachOpenAccessPdf").mockResolvedValueOnce({ saved: true, host: "www.frontiersin.org", message: null });
    await expect(saveOpenAccessCopy("user-1", "p1", "s1", row, takeSlot)).resolves.toEqual({ kind: "pdf", message: null });
    expect(mocks.fetchText).not.toHaveBeenCalled();
    expect(attachPdf).toHaveBeenCalledWith("user-1", "p1", "s1", row, [pdfLink]);
  });

  it("falls back to PDF links when the full text can't be fetched, within the same slot", async () => {
    mocks.fetchText.mockResolvedValueOnce(null);
    const attachPdf = vi.spyOn(importSource, "attachOpenAccessPdf").mockResolvedValueOnce({ saved: false, message: "The PDF could not be obtained." });
    await expect(saveOpenAccessCopy("user-1", "p1", "s1", row, takeSlot)).resolves.toEqual({ kind: "failed", message: "The PDF could not be obtained." });
    expect(attachPdf).toHaveBeenCalledTimes(1);
    expect(takeSlot).toHaveBeenCalledTimes(1);
  });

  it("still tries the PDF links when saving the text throws", async () => {
    mocks.createDocument.mockRejectedValueOnce(new Error("Transaction API error: P2028"));
    const attachPdf = vi.spyOn(importSource, "attachOpenAccessPdf").mockResolvedValueOnce({ saved: true, host: "www.frontiersin.org", message: null });
    await expect(saveOpenAccessCopy("user-1", "p1", "s1", row, takeSlot)).resolves.toEqual({ kind: "pdf", message: null });
    expect(attachPdf).toHaveBeenCalledTimes(1);
  });

  it("skips the Europe PMC check once the fetch limit is known to be spent", async () => {
    await expect(saveOpenAccessCopy("user-1", "p1", "s1", row, takeSlot, () => true)).resolves.toEqual({ kind: "limit" });
    expect(mocks.check).not.toHaveBeenCalled();
    expect(takeSlot).not.toHaveBeenCalled();
    mocks.links.mockResolvedValueOnce({ links: [], found: 0, pmcid: null });
    await expect(saveOpenAccessCopy("user-1", "p1", "s1", row, takeSlot, () => true)).resolves.toEqual({ kind: "none" });
  });

  it("reports failed when the text can't be fetched and there is no PDF link", async () => {
    mocks.links.mockResolvedValueOnce({ links: [], found: 0, pmcid: "PMC3270392" });
    mocks.fetchText.mockResolvedValueOnce(null);
    await expect(saveOpenAccessCopy("user-1", "p1", "s1", row, takeSlot)).resolves.toMatchObject({ kind: "failed" });
  });

  it("asks Europe PMC only when there is a PMCID, and uses no slot when nothing can be saved", async () => {
    mocks.links.mockResolvedValueOnce({ links: [], found: 0, pmcid: null });
    await expect(saveOpenAccessCopy("user-1", "p1", "s1", row, takeSlot)).resolves.toEqual({ kind: "none" });
    mocks.links.mockResolvedValueOnce({ links: [], found: 2, pmcid: null });
    await expect(saveOpenAccessCopy("user-1", "p1", "s1", row, takeSlot)).resolves.toEqual({ kind: "not-allowed" });
    expect(mocks.check).not.toHaveBeenCalled();
    expect(takeSlot).not.toHaveBeenCalled();
  });

  it("reports the limit and fetches nothing when no slot is left", async () => {
    slots = 0;
    await expect(saveOpenAccessCopy("user-1", "p1", "s1", row, takeSlot)).resolves.toEqual({ kind: "limit" });
    expect(mocks.fetchText).not.toHaveBeenCalled();
    expect(mocks.fetchPdf).not.toHaveBeenCalled();
  });
});

describe("Europe PMC text needs both licences reusable", () => {
  it("does not save the text when the article's own licence is NC, though the search said CC BY, and tries the PDF links", async () => {
    mocks.fetchText.mockResolvedValueOnce({ text, licenseUrl: "https://creativecommons.org/licenses/by-nc/3.0/" });
    const attachPdf = vi.spyOn(importSource, "attachOpenAccessPdf").mockResolvedValueOnce({ saved: true, host: "www.frontiersin.org", message: null });
    await expect(saveOpenAccessCopy("user-1", "p1", "s1", row, takeSlot)).resolves.toEqual({ kind: "pdf", message: null });
    expect(mocks.createDocument).not.toHaveBeenCalled();
    expect(mocks.sourceUpdate).not.toHaveBeenCalled();
    expect(attachPdf).toHaveBeenCalledWith("user-1", "p1", "s1", row, [pdfLink]);
  });

  it("saves the text when the search licence and the article's own licence are both CC BY", async () => {
    mocks.fetchText.mockResolvedValueOnce({ text, licenseUrl: "https://creativecommons.org/licenses/by/4.0/" });
    await expect(saveOpenAccessCopy("user-1", "p1", "s1", row, takeSlot)).resolves.toEqual({ kind: "text" });
    expect(mocks.createDocument).toHaveBeenCalledTimes(1);
  });

  it("does not save the text when the article gives no licence of its own", async () => {
    mocks.fetchText.mockResolvedValueOnce({ text, licenseUrl: null });
    const attachPdf = vi.spyOn(importSource, "attachOpenAccessPdf").mockResolvedValueOnce({ saved: false, message: "The PDF could not be obtained." });
    await expect(saveOpenAccessCopy("user-1", "p1", "s1", row, takeSlot)).resolves.toMatchObject({ kind: "failed" });
    expect(mocks.createDocument).not.toHaveBeenCalled();
    expect(mocks.sourceUpdate).not.toHaveBeenCalled();
    expect(attachPdf).toHaveBeenCalledTimes(1);
  });
});
