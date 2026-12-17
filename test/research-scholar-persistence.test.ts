import { expect, it, vi, beforeEach } from "vitest";
import { importScholarSource, attachScholarDocument } from "@/src/features/research/server/scholar/import-source";
import { findDiscoveredUploadMatch } from "@/src/features/research/server/scholar/upload-match";
import type { ScholarResult } from "@/src/features/research/domain/scholar";

const models = vi.hoisted(() => ({
  source: { findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
  document: { findFirst: vi.fn() },
}));
vi.mock("@/src/lib/db/client", () => ({ prisma: { researchSource: models.source, document: models.document } }));
vi.mock("@/src/lib/config/env", () => ({ env: {} }));
vi.mock("@/src/features/documents/server/uploads", () => ({ createPdfDocumentFromUpload: vi.fn() }));

const discovered: ScholarResult = {
  key: "openalex:W1", externalId: "W1", doi: "10.1234/same", provider: "openalex",
  title: "A study on retrieval practice", authors: [{ family: "Alvarez", given: "Tara" }],
  year: 2022, publication: "Journal of Learning", type: "journal-article", abstract: null, citedByCount: 0,
  isOpenAccess: true, pdfUrl: "https://example.org/paper.pdf", landingUrl: "https://example.org/paper",
};

beforeEach(() => { vi.resetAllMocks(); });

it.each([[null, "METADATA_ONLY"], ["Abstract text", "ABSTRACT_ONLY"]])(
  "derives %s from actual stored evidence even if the provider advertises a PDF",
  async (abstract, access) => {
    models.source.findMany.mockResolvedValueOnce([]);
    models.source.create.mockResolvedValueOnce({ id: "new", access });
    expect(await importScholarSource("student", "project", { ...discovered, abstract }, false)).toMatchObject({ status: "added" });
    expect(models.source.create.mock.calls[0][0].data).toMatchObject({
      userId: "student", projectId: "project", origin: "DISCOVERED", metadataVerified: true, access,
      externalSource: "openalex", externalId: "W1", abstract,
    });
  },
);

it("blocks an exact duplicate even when the student accepts a similar title", async () => {
  models.source.findMany.mockResolvedValueOnce([{ id: "already", position: 0, ...discovered }]);
  expect(await importScholarSource("student", "project", discovered, true)).toMatchObject({
    status: "duplicate", source: { id: "already" },
  });
  expect(models.source.create).not.toHaveBeenCalled();
});

it("promotes only after a readable owned document is attached and retains the source id", async () => {
  models.source.findFirst.mockResolvedValueOnce({ documentId: null, abstract: "Summary", document: null }).mockResolvedValueOnce(null);
  models.document.findFirst.mockResolvedValueOnce({ extractionStatus: "READY" });
  models.source.updateMany.mockResolvedValueOnce({ count: 1 });
  expect(await attachScholarDocument("student", "project", "existing", "pdf")).toBe("FULL_TEXT");
  expect(models.document.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "pdf", userId: "student" } }));
  expect(models.source.updateMany).toHaveBeenCalledWith({
    where: { id: "existing", userId: "student", projectId: "project", documentId: null },
    data: { documentId: "pdf", access: "FULL_TEXT" },
  });
});

it("offers a matching verified record and leaves the uploaded document unlinked before confirmation", async () => {
  models.source.findFirst.mockResolvedValueOnce({ id: "source", title: "Verified title" });
  const offer = await findDiscoveredUploadMatch("student", "project", { id: "pdf", extractedText: "DOI: 10.1234/SAME" });
  expect(offer).toEqual({ sourceId: "source", title: "Verified title", documentId: "pdf" });
  expect(models.source.findFirst).toHaveBeenCalledWith(expect.objectContaining({
    where: expect.objectContaining({ userId: "student", projectId: "project", origin: "DISCOVERED", doi: "10.1234/same" }),
  }));
  expect(models.source.updateMany).not.toHaveBeenCalled();
});

it("offers nothing when the only DOI in the upload is in its reference list", async () => {
  const text = "A study of retrieval practice\nAbstract. We test spacing.\n\n5. References\n[1] Smith. Other work. doi:10.9999/other";
  models.source.findFirst.mockResolvedValue({ id: "source", title: "Other work" });
  expect(await findDiscoveredUploadMatch("student", "project", { id: "pdf", extractedText: text })).toBeNull();
  expect(models.source.findFirst).not.toHaveBeenCalled();
});

it("offers a match for the DOI printed before the references", async () => {
  models.source.findFirst.mockResolvedValueOnce({ id: "source", title: "Verified title" });
  const text = "A study\ndoi:10.1234/same\nAbstract.\n\nWorks Cited\n[1] doi:10.9999/other";
  const offer = await findDiscoveredUploadMatch("student", "project", { id: "pdf", extractedText: text });
  expect(offer).toEqual({ sourceId: "source", title: "Verified title", documentId: "pdf" });
  expect(models.source.findFirst).toHaveBeenCalledWith(expect.objectContaining({
    where: expect.objectContaining({ doi: "10.1234/same" }),
  }));
});

it("compares a resolver-URL DOI in the upload in its normal form", async () => {
  models.source.findFirst.mockResolvedValueOnce({ id: "source", title: "Verified title" });
  await findDiscoveredUploadMatch("student", "project", { id: "pdf", extractedText: "https://doi.org/10.1234/X" });
  expect(models.source.findFirst).toHaveBeenCalledWith(expect.objectContaining({
    where: expect.objectContaining({ doi: "10.1234/x" }),
  }));
});
