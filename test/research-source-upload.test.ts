import { beforeEach, describe, expect, it, vi } from "vitest";
import { DocumentExtractionStatus, DocumentOrigin } from "@prisma/client";

// R2-6: one flow that creates a Document and a ResearchSource.
//
// The point of these tests is that there is no second upload pipeline. The
// rate limit, the 20 MB cap, content hashing, dedupe, storage and the
// extraction pass all belong to `documents/server/uploads.ts`, and this
// asserts the research path goes through it rather than beside it.

const mocks = vi.hoisted(() => ({
  createPdfDocumentFromUpload: vi.fn(),
  count: vi.fn(),
  create: vi.fn(),
  findFirst: vi.fn(),
  aggregate: vi.fn(),
  documentFindFirst: vi.fn(),
}));

vi.mock("@/src/features/documents/server/uploads", () => ({
  createPdfDocumentFromUpload: mocks.createPdfDocumentFromUpload,
}));

vi.mock("@/src/lib/db/client", () => ({
  prisma: {
    researchSource: {
      count: mocks.count,
      create: mocks.create,
      findFirst: mocks.findFirst,
      aggregate: mocks.aggregate,
    },
    document: { findFirst: mocks.documentFindFirst },
  },
}));

vi.mock("@/src/features/research/domain/scholar-pdf", async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  return Object.fromEntries(Object.entries(original).map(([name, value]) =>
    [name, typeof value === "function" ? vi.fn(value as (...args: unknown[]) => unknown) : value]));
});

import * as scholarPdf from "@/src/features/research/domain/scholar-pdf";
import { addUploadedSource } from "@/src/features/research/server/sources";
import { MAX_SOURCES_PER_PROJECT } from "@/src/features/research/domain/limits";

const form = new FormData();

beforeEach(() => {
  for (const mock of Object.values(mocks)) {
    mock.mockReset();
  }
  mocks.count.mockResolvedValue(0);
  mocks.findFirst.mockResolvedValue(null);
  mocks.aggregate.mockResolvedValue({ _max: { position: null } });
  mocks.create.mockResolvedValue({ id: "s1" });
  mocks.createPdfDocumentFromUpload.mockResolvedValue({
    status: "success",
    documentId: "d1",
    documentTitle: "A paper",
    reused: false,
  });
  mocks.documentFindFirst.mockResolvedValue({
    id: "d1",
    title: "A paper",
    extractionStatus: DocumentExtractionStatus.READY,
  });
});

describe("reusing the existing upload path", () => {
  it("goes through the shared pipeline rather than a second one", async () => {
    await addUploadedSource("user-1", "p1", form);

    expect(mocks.createPdfDocumentFromUpload).toHaveBeenCalledTimes(1);
  });

  it("tags the document as a research source", async () => {
    // Decision D1: research sources are hidden from /documents behind a
    // filter, which is only possible because they are tagged here.
    await addUploadedSource("user-1", "p1", form);

    expect(mocks.createPdfDocumentFromUpload).toHaveBeenCalledWith(
      form,
      DocumentOrigin.RESEARCH_SOURCE,
    );
  });

  it("creates exactly one source for the document", async () => {
    const result = await addUploadedSource("user-1", "p1", form);

    expect(result).toEqual({ ok: true, id: "s1" });
    expect(mocks.create.mock.calls[0][0].data.documentId).toBe("d1");
  });
});

describe("a reused document", () => {
  it("is reported, so the title the student may have chosen is left alone", async () => {
    mocks.createPdfDocumentFromUpload.mockResolvedValue({
      status: "success",
      documentId: "d1",
      documentTitle: "A paper",
      reused: true,
    });

    const result = await addUploadedSource("user-1", "p1", form);

    expect(result).toEqual({ ok: true, id: "s1", reused: true });
  });
});

describe("the cap is checked before anything is stored", () => {
  it("refuses without uploading the file", async () => {
    // Storing the object first and refusing after would leave a file in the
    // bucket with no row pointing at it, and nothing to clean it up.
    mocks.count.mockResolvedValue(MAX_SOURCES_PER_PROJECT);

    const result = await addUploadedSource("user-1", "p1", form);

    expect(result).toEqual({ ok: false, reason: "cap" });
    expect(mocks.createPdfDocumentFromUpload).not.toHaveBeenCalled();
  });
});

describe("the extraction status decides the tier", () => {
  it("reads it back off the document rather than trusting the upload result", async () => {
    // A reused document was extracted on some earlier upload, so the result of
    // *this* call says nothing about whether its text is readable.
    await addUploadedSource("user-1", "p1", form);

    expect(mocks.documentFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "d1", userId: "user-1" } }),
    );
  });

  it("scopes that read to the caller", async () => {
    await addUploadedSource("user-1", "p1", form);

    const { where } = mocks.documentFindFirst.mock.calls[0][0];
    expect(where.userId).toBe("user-1");
  });

  it("still creates the source for a scanned PDF, so the citation survives", async () => {
    mocks.documentFindFirst.mockResolvedValue({
      id: "d1",
      title: "A scan",
      extractionStatus: DocumentExtractionStatus.INSUFFICIENT,
    });

    const result = await addUploadedSource("user-1", "p1", form);

    expect(result).toEqual({ ok: true, id: "s1" });
    expect(mocks.create.mock.calls[0][0].data.access).toBe("METADATA_ONLY");
  });
});

describe("a PDF already in this project", () => {
  it("says so rather than adding the same paper twice", async () => {
    // The upload path reuses a Document by content hash, so without this the
    // reference list would carry one paper under two entries.
    mocks.createPdfDocumentFromUpload.mockResolvedValue({
      status: "success",
      documentId: "d1",
      documentTitle: "A paper",
      reused: true,
    });
    mocks.findFirst.mockResolvedValue({ id: "existing" });

    const result = await addUploadedSource("user-1", "p1", form);

    expect(result).toEqual({
      ok: false,
      reason: "duplicate",
      sourceId: "existing",
    });
    expect(mocks.create).not.toHaveBeenCalled();
  });
});

describe("when the upload itself fails", () => {
  it("passes a validation message straight through", async () => {
    mocks.createPdfDocumentFromUpload.mockResolvedValue({
      status: "invalid",
      fieldErrors: { file: "Only PDF uploads are supported in this phase." },
    });

    const result = await addUploadedSource("user-1", "p1", form);

    expect(result).toEqual({
      ok: false,
      reason: "invalid",
      message: "Only PDF uploads are supported in this phase.",
    });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("passes a storage or rate-limit message straight through", async () => {
    mocks.createPdfDocumentFromUpload.mockResolvedValue({
      status: "error",
      message: "Too many uploads at once. Wait a few minutes and try again.",
    });

    const result = await addUploadedSource("user-1", "p1", form);

    expect(result).toEqual({
      ok: false,
      reason: "upload",
      message: "Too many uploads at once. Wait a few minutes and try again.",
    });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("creates no source when the document cannot be read back", async () => {
    mocks.documentFindFirst.mockResolvedValue(null);

    const result = await addUploadedSource("user-1", "p1", form);

    expect(result.ok).toBe(false);
    expect(mocks.create).not.toHaveBeenCalled();
  });
});

describe("a student's own upload is not licence-checked", () => {
  it("still stores a CC BY-NC paper, and no licence rule is consulted", async () => {
    const own = new FormData();
    own.set("file", new File(["%PDF-1.4 CC BY-NC licensed paper"], "cc-by-nc-paper.pdf", { type: "application/pdf" }));

    const result = await addUploadedSource("user-1", "p1", own);

    expect(result).toEqual({ ok: true, id: "s1" });
    expect(mocks.createPdfDocumentFromUpload).toHaveBeenCalledWith(own, DocumentOrigin.RESEARCH_SOURCE);
    for (const [name, value] of Object.entries(scholarPdf)) {
      if (typeof value === "function") expect(vi.mocked(value as () => unknown), name).not.toHaveBeenCalled();
    }
  });
});
