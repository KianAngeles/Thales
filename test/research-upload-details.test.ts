import { beforeEach, describe, expect, it, vi } from "vitest";

// Free details for a fresh upload: identifier rule, free lookup, title
// fallbacks. No network (the lookup is mocked) and never a metered call.

const mocks = vi.hoisted(() => ({
  findFirst: vi.fn(),
  updateMany: vi.fn(),
  findScholarIdentifier: vi.fn(),
  runMetered: vi.fn(),
}));

vi.mock("@/src/lib/db/client", () => ({
  prisma: { researchSource: { findFirst: mocks.findFirst, updateMany: mocks.updateMany } },
}));
vi.mock("@/src/features/research/server/scholar/discovery", () => ({
  findScholarIdentifier: mocks.findScholarIdentifier,
}));
vi.mock("@/src/features/research/server/scholar/import-source", () => ({ attachScholarDocument: vi.fn() }));
vi.mock("@/src/features/research/server/library-candidates", () => ({
  placeLibraryDocument: vi.fn(),
  readLibraryOpenings: vi.fn(),
  readSourcesForLibrary: vi.fn(),
}));
vi.mock("@/src/features/usage/server/meter", () => ({ runMetered: mocks.runMetered }));

import { readOpeningArxivId } from "@/src/features/research/domain/library-match";
import {
  fillDetailsForUpload,
  pickUploadTitle,
} from "@/src/features/research/server/upload-details";

const looked = {
  title: "Teacher workload and burnout",
  authors: [{ family: "Reyes", given: "A." }],
  year: 2019,
  publication: "Philippine Journal of Education",
  publisher: null,
  volume: null,
  issue: null,
  pages: null,
  landingUrl: "https://doi.org/10.1234/abc",
  doi: "10.1234/abc",
};

function source(extractedText: string, originalFileName = "burnout-study.pdf") {
  mocks.findFirst.mockResolvedValue({
    title: "burnout-study",
    document: { originalFileName, extractedText },
  });
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.updateMany.mockResolvedValue({ count: 1 });
});

describe("readOpeningArxivId", () => {
  it("reads a new-style ID and drops the version", () => {
    expect(readOpeningArxivId("Title\narXiv:2101.01234v2 [cs.CL]")).toBe("2101.01234");
  });

  it("reads an old-style ID", () => {
    expect(readOpeningArxivId("arXiv:hep-th/9901001v1")).toBe("hep-th/9901001");
  });

  it("ignores an ID that only appears after the References heading", () => {
    expect(readOpeningArxivId("Body text.\n\n## References\n\n[1] arXiv:2101.01234")).toBeNull();
  });

  it("ignores a bare number", () => {
    expect(readOpeningArxivId("measured 2101.01234 units")).toBeNull();
  });
});

describe("pickUploadTitle", () => {
  it("ignores a Word artifact and falls to the first heading", () => {
    expect(
      pickUploadTitle({
        embeddedTitle: "Microsoft Word - final.docx",
        opening: "[Page 1]\n\n## Teacher workload and burnout\n\nBody",
        fileName: "x.pdf",
      }),
    ).toBe("Teacher workload and burnout");
  });

  it("ignores 'untitled'", () => {
    expect(pickUploadTitle({ embeddedTitle: "untitled", opening: "no heading", fileName: "study.pdf" })).toBe("study");
  });

  it("uses a prose embedded title first", () => {
    expect(
      pickUploadTitle({
        embeddedTitle: "Teacher workload and burnout",
        opening: "## Something else",
        fileName: "x.pdf",
      }),
    ).toBe("Teacher workload and burnout");
  });

  it("falls back to the file name without .pdf", () => {
    expect(pickUploadTitle({ embeddedTitle: null, opening: "plain text only", fileName: "Chapter 2.PDF" })).toBe("Chapter 2");
  });

  it("does not take a section label as the title", () => {
    expect(pickUploadTitle({ embeddedTitle: null, opening: "## Abstract\n\ntext", fileName: "paper.pdf" })).toBe("paper");
  });
});

describe("fillDetailsForUpload", () => {
  it("looks up a DOI printed on page 1 and writes the details unconfirmed", async () => {
    source("[Page 1]\n\n## A paper\n\nhttps://doi.org/10.1234/abc\n\nBody");
    mocks.findScholarIdentifier.mockResolvedValue({ kind: "found", result: looked });

    await expect(fillDetailsForUpload("u1", "s1")).resolves.toBe("doi");

    expect(mocks.findScholarIdentifier).toHaveBeenCalledWith("10.1234/abc");
    expect(mocks.updateMany).toHaveBeenCalledWith({
      where: { id: "s1", userId: "u1" },
      data: expect.objectContaining({
        doi: "10.1234/abc",
        title: "Teacher workload and burnout",
        metadataVerified: false,
      }),
    });
  });

  it("makes no lookup for a DOI that only appears in the reference list", async () => {
    source("[Page 1]\n\n## My own findings\n\nBody\n\n## References\n\n[1] doi:10.9999/other");

    await expect(
      fillDetailsForUpload("u1", "s1", { embeddedTitle: "Microsoft Word - final.docx" }),
    ).resolves.toBe("none");

    expect(mocks.findScholarIdentifier).not.toHaveBeenCalled();
    expect(mocks.updateMany).toHaveBeenCalledWith({
      where: { id: "s1", userId: "u1" },
      data: { title: "My own findings", metadataVerified: false },
    });
  });

  it("uses an arXiv ID when there is no DOI", async () => {
    source("[Page 1]\n\narXiv:2101.01234v2 [cs.CL]\n\nBody");
    mocks.findScholarIdentifier.mockResolvedValue({ kind: "found", result: { ...looked, doi: null } });

    await expect(fillDetailsForUpload("u1", "s1")).resolves.toBe("arxiv");

    expect(mocks.findScholarIdentifier).toHaveBeenCalledWith("2101.01234");
  });

  it("treats a throwing lookup as no identifier", async () => {
    source("DOI https://doi.org/10.1234/abc\n\nbody");
    mocks.findScholarIdentifier.mockRejectedValue(new Error("network"));

    await expect(fillDetailsForUpload("u1", "s1")).resolves.toBe("none");

    // No DOI is written on a failed lookup; only the fallback title.
    expect(mocks.updateMany.mock.calls[0][0].data).toEqual({ title: "burnout-study", metadataVerified: false });
  });

  it("treats a lookup that finds nothing as no identifier", async () => {
    source("DOI https://doi.org/10.1234/abc\n\nbody");
    mocks.findScholarIdentifier.mockResolvedValue({ kind: "missing", identifier: "10.1234/abc" });

    await expect(fillDetailsForUpload("u1", "s1")).resolves.toBe("none");
  });

  it("never meters", async () => {
    source("no identifier here");

    await fillDetailsForUpload("u1", "s1");

    expect(mocks.runMetered).not.toHaveBeenCalled();
  });

  it("does nothing for a source that is not the caller's", async () => {
    mocks.findFirst.mockResolvedValue(null);

    await expect(fillDetailsForUpload("u1", "s1")).resolves.toBe("none");

    expect(mocks.updateMany).not.toHaveBeenCalled();
  });
});
