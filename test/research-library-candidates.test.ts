import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ raw: vi.fn() }));
vi.mock("@/src/lib/db/client", () => ({ prisma: { $queryRaw: mocks.raw } }));

import { listLibraryCandidates, readLibraryDocuments, readLibraryOpenings } from "@/src/features/research/server/library-candidates";

beforeEach(() => vi.resetAllMocks());

function sqlOf(call: unknown[]) {
  const strings = call[0] as { strings?: string[]; sql?: string } | string[];
  const parts = Array.isArray(strings) ? strings : (strings.strings ?? [strings.sql ?? ""]);
  return { text: parts.join("?"), values: call.slice(1) };
}
function lastQuery() {
  const call = mocks.raw.mock.lastCall!;
  // Tagged template: first arg is the strings array. A Prisma.Sql object has .strings.
  return Array.isArray(call[0]) ? { text: (call[0] as string[]).join("?"), values: call.slice(1) } : sqlOf(call);
}

it("lists only the user's READY Library and chat-attachment documents, never selecting the full text", async () => {
  const createdAt = new Date("2026-01-01");
  mocks.raw.mockResolvedValue([{ id: "d1", title: "Paper", createdAt, opening: "Abstract ..." }]);
  const rows = await listLibraryCandidates("user-1");
  expect(rows).toEqual([{ id: "d1", title: "Paper", createdAt, opening: "Abstract ..." }]);
  const { text, values } = lastQuery();
  expect(text).toContain(`left("extractedText", 4000)`);
  const selected = text.slice(text.indexOf("SELECT"), text.indexOf("FROM")).replace(`left("extractedText", 4000)`, "");
  expect(selected).not.toContain("extractedText");
  expect(selected).not.toContain("*");
  expect(text).toContain(`"userId"`);
  expect(text).toContain(`"sourceType" = 'PDF'`);
  expect(text).toContain("'LIBRARY'");
  expect(text).toContain("'CHAT_ATTACHMENT'");
  expect(text).not.toContain("RESEARCH_SOURCE");
  expect(text).toContain("'READY'");
  expect(values).toContain("user-1");
});

it("reads openings of named documents, owner-scoped, with an empty list skipping the query", async () => {
  expect(await readLibraryOpenings("user-1", [])).toEqual(new Map());
  expect(mocks.raw).not.toHaveBeenCalled();
  mocks.raw.mockResolvedValue([{ id: "d1", opening: "doi: 10.1/x" }]);
  const map = await readLibraryOpenings("user-1", ["d1", "d2"]);
  expect([...map]).toEqual([["d1", "doi: 10.1/x"]]);
  const { text } = lastQuery();
  expect(text).toContain(`left("extractedText", 4000)`);
  expect(text).toContain(`"userId"`);
  expect(text).toContain(`"sourceType" = 'PDF'`);
  expect(text).toContain("'LIBRARY'");
  expect(text).not.toContain("RESEARCH_SOURCE");
});

it("reads each document's opening and createdAt, owner-scoped, never the full text", async () => {
  const createdAt = new Date("2026-02-03T00:00:00.000Z");
  mocks.raw.mockResolvedValue([{ id: "d1", opening: null, createdAt }]);
  const map = await readLibraryDocuments("user-1", ["d1"]);
  expect([...map]).toEqual([["d1", { opening: "", createdAt }]]);
  const { text, values } = lastQuery();
  const selected = text.slice(text.indexOf("SELECT"), text.indexOf("FROM")).replace(`left("extractedText", 4000)`, "");
  expect(selected).toContain(`"createdAt"`);
  expect(selected).not.toContain("extractedText");
  expect(text).toContain(`"userId"`);
  expect(text).toContain(`"sourceType" = 'PDF'`);
  expect(text).not.toContain("RESEARCH_SOURCE");
  expect(values).toContain("user-1");
});

it("reads the project's sources holding these documents or carrying any DOI, owner- and project-scoped", async () => {
  const findMany = vi.fn().mockResolvedValue([]);
  const { prisma } = await import("@/src/lib/db/client");
  (prisma as unknown as { researchSource: unknown }).researchSource = { findMany };
  const { readSourcesForLibrary } = await import("@/src/features/research/server/library-candidates");
  await readSourcesForLibrary("u1", "p1", ["d1"], ["10.1234/x"]);
  // Stored DOIs may be typed by hand ("https://doi.org/10.1/X"), so they are
  // compared after normalising, not in the query.
  expect(findMany.mock.calls[0][0].where).toEqual({
    userId: "u1", projectId: "p1", OR: [{ documentId: { in: ["d1"] } }, { doi: { not: null } }],
  });
});
