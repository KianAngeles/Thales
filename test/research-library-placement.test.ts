import { expect, it, vi } from "vitest";

vi.mock("@/src/lib/db/client", () => ({ prisma: {} }));

import { placeLibraryDocument } from "@/src/features/research/server/library-candidates";

const source = (extra: Record<string, unknown>) => ({ id: "s1", documentId: null, doi: "10.1234/x", origin: "DISCOVERED", document: null, ...extra });

it("merges into a same-DOI discovered source with no document", () => {
  expect(placeLibraryDocument([source({})], "d1", "10.1234/x")).toEqual({ state: "mergeable", sourceId: "s1" });
});

it("merges into a same-DOI source typed in by hand with no document", () => {
  expect(placeLibraryDocument([source({ origin: "MANUAL" })], "d1", "10.1234/x")).toEqual({ state: "mergeable", sourceId: "s1" });
});

it("blocks as in-project only when the same-DOI source has its own document", () => {
  const owned = source({ documentId: "other", document: { extractionStatus: "READY" } });
  expect(placeLibraryDocument([owned], "d1", "10.1234/x")).toEqual({ state: "in-project", sourceId: "s1" });
});

it("is in-project when a source already holds this document", () => {
  expect(placeLibraryDocument([source({ documentId: "d1", doi: null })], "d1", null)).toEqual({ state: "in-project", sourceId: "s1" });
});

it("merges into a same-DOI source whose own document is a scan (INSUFFICIENT)", () => {
  const scanned = source({ origin: "MANUAL", documentId: "scan", document: { extractionStatus: "INSUFFICIENT" } });
  expect(placeLibraryDocument([scanned], "d1", "10.1234/x")).toEqual({ state: "mergeable", sourceId: "s1" });
});

it("merges into a same-DOI source whose own document failed to read (FAILED)", () => {
  const failed = source({ origin: "UPLOAD", documentId: "bad", document: { extractionStatus: "FAILED" } });
  expect(placeLibraryDocument([failed], "d1", "10.1234/x")).toEqual({ state: "mergeable", sourceId: "s1" });
});

it("matches a hand-typed DOI in URL or upper-case form: merges when it has no readable PDF", () => {
  const typed = source({ origin: "MANUAL", doi: "https://doi.org/10.1234/X" });
  expect(placeLibraryDocument([typed], "d1", "10.1234/x")).toEqual({ state: "mergeable", sourceId: "s1" });
});

it("matches a hand-typed DOI in another form: blocks when it has a readable PDF", () => {
  const typed = source({ origin: "MANUAL", doi: "doi:10.1234/X", documentId: "own", document: { extractionStatus: "READY" } });
  expect(placeLibraryDocument([typed], "d1", "10.1234/x")).toEqual({ state: "in-project", sourceId: "s1" });
});
