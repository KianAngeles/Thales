import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  docFind: vi.fn(), raw: vi.fn(), sources: vi.fn(), update: vi.fn(), updateMany: vi.fn(), create: vi.fn(), count: vi.fn(),
  lookup: vi.fn(), attach: vi.fn(), extract: vi.fn(), meter: vi.fn(), turn: vi.fn(), first: vi.fn(), aggregate: vi.fn(),
}));
vi.mock("@/src/lib/db/client", () => ({
  prisma: {
    $queryRaw: mocks.raw,
    document: { findFirst: mocks.docFind },
    researchSource: { findMany: mocks.sources, findFirst: mocks.first, aggregate: mocks.aggregate, updateMany: mocks.updateMany, create: mocks.create, count: mocks.count },
  },
}));
vi.mock("@/src/features/research/server/scholar/discovery", () => ({ findScholarIdentifier: mocks.lookup }));
vi.mock("@/src/features/research/server/scholar/import-source", () => ({ attachScholarDocument: mocks.attach }));
vi.mock("@/src/features/research/server/metadata-extraction", () => ({ extractSourceMetadata: mocks.extract }));
vi.mock("@/src/features/usage/server/meter", () => ({ runMetered: mocks.meter, beginMeteredTurn: mocks.turn }));

import { addLibrarySource } from "@/src/features/research/server/add-library-source";

const DOI = "10.1234/abcd";
const doc = (extra = {}) => ({ id: "d1", title: "Doc title", extractionStatus: "READY", ...extra });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.docFind.mockResolvedValue(doc());
  mocks.raw.mockResolvedValue([{ id: "d1", opening: "Some paper. doi: " + DOI }]);
  mocks.sources.mockResolvedValue([]);
  mocks.count.mockResolvedValue(3);
  mocks.first.mockResolvedValue(null);
  mocks.aggregate.mockResolvedValue({ _max: { position: 2 } });
  mocks.create.mockResolvedValue({ id: "new-src" });
  mocks.updateMany.mockResolvedValue({ count: 1 });
  mocks.lookup.mockResolvedValue({ kind: "missing", identifier: DOI });
  mocks.attach.mockResolvedValue("FULL_TEXT");
  // createSourceFromDocument reads the positions and the same-document duplicate.
  mocks.sources.mockImplementation(async () => []);
});

it("adds a new source holding the document, never changing the document", async () => {
  const result = await addLibrarySource("u1", "p1", "d1");
  expect(result).toEqual({ status: "added", sourceId: "new-src" });
  expect(mocks.create.mock.calls[0][0].data).toMatchObject({ documentId: "d1", userId: "u1", projectId: "p1", metadataVerified: false });
  const where = mocks.docFind.mock.calls[0][0].where;
  expect(where).toMatchObject({ id: "d1", userId: "u1", sourceType: "PDF", origin: { in: ["LIBRARY", "CHAT_ATTACHMENT"] } });
});

it("always stores the opening's DOI, and fills the rest from the free lookup unverified", async () => {
  mocks.lookup.mockResolvedValue({
    kind: "found",
    result: { title: "Looked up", authors: [{ family: "Doe", given: "J" }], year: 2020, publication: "Journal", publisher: "Pub", volume: "1", issue: "2", pages: "3-4", landingUrl: "https://x.test", doi: DOI },
  });
  await addLibrarySource("u1", "p1", "d1");
  expect(mocks.lookup).toHaveBeenCalledWith(DOI);
  const data = mocks.updateMany.mock.calls.at(-1)![0].data;
  expect(data).toMatchObject({ doi: DOI, title: "Looked up", year: 2020, publication: "Journal", metadataVerified: false });
  expect(JSON.stringify(mocks.updateMany.mock.calls)).not.toContain('"metadataVerified":true');
});

it("keeps the document title and still stores the DOI when the lookup fails", async () => {
  mocks.lookup.mockResolvedValue({ kind: "unavailable" });
  const result = await addLibrarySource("u1", "p1", "d1");
  expect(result.status).toBe("added");
  const data = mocks.updateMany.mock.calls.at(-1)![0].data;
  expect(data).toEqual({ doi: DOI });
  mocks.lookup.mockRejectedValueOnce(new Error("boom"));
  expect((await addLibrarySource("u1", "p1", "d1")).status).toBe("added");
});

it("does no lookup when the opening has no DOI", async () => {
  mocks.raw.mockResolvedValue([{ id: "d1", opening: "No identifier here" }]);
  await addLibrarySource("u1", "p1", "d1");
  expect(mocks.lookup).not.toHaveBeenCalled();
});

it("lands an INSUFFICIENT document as metadata-only, with no lookup", async () => {
  mocks.docFind.mockResolvedValue(doc({ extractionStatus: "INSUFFICIENT" }));
  mocks.raw.mockResolvedValue([{ id: "d1", opening: "" }]);
  expect((await addLibrarySource("u1", "p1", "d1")).status).toBe("added");
  expect(mocks.create.mock.calls[0][0].data.access).toBe("METADATA_ONLY");
  expect(mocks.lookup).not.toHaveBeenCalled();
});

it("merges into a metadata-only discovered source with the same DOI", async () => {
  mocks.sources.mockResolvedValue([{ id: "disc", documentId: null, doi: DOI, origin: "DISCOVERED", document: null }]);
  expect(await addLibrarySource("u1", "p1", "d1")).toEqual({ status: "merged", sourceId: "disc" });
  expect(mocks.attach).toHaveBeenCalledWith("u1", "p1", "disc", "d1");
  expect(mocks.create).not.toHaveBeenCalled();
});

it("reports already when the merge attach is refused", async () => {
  mocks.sources.mockResolvedValue([{ id: "disc", documentId: null, doi: DOI, origin: "DISCOVERED", document: null }]);
  mocks.attach.mockResolvedValue(null);
  expect(await addLibrarySource("u1", "p1", "d1")).toEqual({ status: "already", sourceId: "disc" });
});

it("reports already for a source with its own document, creating nothing", async () => {
  mocks.sources.mockResolvedValue([{ id: "own", documentId: "other", doi: DOI, origin: "DISCOVERED", document: { extractionStatus: "READY" } }]);
  expect(await addLibrarySource("u1", "p1", "d1")).toEqual({ status: "already", sourceId: "own" });
  expect(mocks.create).not.toHaveBeenCalled();
  expect(mocks.attach).not.toHaveBeenCalled();
});

it("reports already for a same-DOI source with its own document, and for this very document", async () => {
  mocks.sources.mockResolvedValue([{ id: "up", documentId: "own", doi: DOI, origin: "MANUAL", document: { extractionStatus: "READY" } }]);
  expect(await addLibrarySource("u1", "p1", "d1")).toEqual({ status: "already", sourceId: "up" });
  mocks.sources.mockResolvedValue([{ id: "same", documentId: "d1", doi: null, origin: "UPLOAD", document: { extractionStatus: "READY" } }]);
  expect(await addLibrarySource("u1", "p1", "d1")).toEqual({ status: "already", sourceId: "same" });
  expect(mocks.create).not.toHaveBeenCalled();
});

it("refuses a document that is not the user's Library PDF as unknown", async () => {
  mocks.docFind.mockResolvedValue(null);
  expect(await addLibrarySource("u1", "p1", "d1")).toEqual({ status: "unknown" });
  expect(mocks.create).not.toHaveBeenCalled();
});

it("says still-reading for PENDING and unknown for FAILED", async () => {
  mocks.docFind.mockResolvedValue(doc({ extractionStatus: "PENDING" }));
  expect(await addLibrarySource("u1", "p1", "d1")).toEqual({ status: "still-reading" });
  mocks.docFind.mockResolvedValue(doc({ extractionStatus: "FAILED" }));
  expect(await addLibrarySource("u1", "p1", "d1")).toEqual({ status: "unknown" });
  expect(mocks.create).not.toHaveBeenCalled();
});

it("stops at the cap", async () => {
  mocks.count.mockResolvedValue(50);
  expect(await addLibrarySource("u1", "p1", "d1")).toEqual({ status: "cap" });
  expect(mocks.create).not.toHaveBeenCalled();
});

it("spends nothing: no metered call and no metadata extraction on added, merged or lookup-found paths", async () => {
  await addLibrarySource("u1", "p1", "d1");
  mocks.lookup.mockResolvedValue({ kind: "found", result: { title: "T", authors: [], year: 2020, publication: "J", publisher: null, volume: null, issue: null, pages: null, landingUrl: null, doi: DOI } });
  await addLibrarySource("u1", "p1", "d1");
  mocks.sources.mockResolvedValue([{ id: "disc", documentId: null, doi: DOI, origin: "DISCOVERED", document: null }]);
  expect((await addLibrarySource("u1", "p1", "d1")).status).toBe("merged");
  expect(mocks.meter).not.toHaveBeenCalled();
  expect(mocks.turn).not.toHaveBeenCalled();
  expect(mocks.extract).not.toHaveBeenCalled();
});

it("ignores a DOI that appears only in the reference list: no DOI stored, no lookup", async () => {
  mocks.raw.mockResolvedValue([{ id: "d1", opening: "Lecture 4 handout\n\n## References\nWalker 2009. doi: " + DOI }]);
  expect((await addLibrarySource("u1", "p1", "d1")).status).toBe("added");
  expect(mocks.lookup).not.toHaveBeenCalled();
  expect(mocks.update).not.toHaveBeenCalled();
  expect(mocks.updateMany).not.toHaveBeenCalled();
});

it("attaches the Library PDF to a same-DOI source whose own document is a scan", async () => {
  mocks.sources.mockResolvedValue([{ id: "scan", documentId: "old", doi: DOI, origin: "MANUAL", document: { extractionStatus: "INSUFFICIENT" } }]);
  expect(await addLibrarySource("u1", "p1", "d1")).toEqual({ status: "merged", sourceId: "scan" });
  expect(mocks.create).not.toHaveBeenCalled();
});
