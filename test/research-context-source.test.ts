import { beforeEach, expect, it, vi } from "vitest";

const { findFirst } = vi.hoisted(() => ({ findFirst: vi.fn() }));
vi.mock("@/src/lib/db/client", () => ({ prisma: { researchSource: { findFirst } } }));

import { readProjectContextSource } from "@/src/features/research/server/context-panel";

const quote = "Sleep deprivation reduced recall by a third in the delayed test.";
const card = {
  objective: "Measure sleep and recall",
  findings: [
    { claim: "Sleep loss cut recall.", pageRef: "p. 4", id: "f-page", quote, pdfPage: 4, section: null },
    { claim: "Text-only finding.", pageRef: "§2", id: "f-section", quote, pdfPage: null, section: "§2 Results" },
    { claim: "No location.", pageRef: "", id: "f-none", quote: "", pdfPage: null, section: null },
  ],
  pageCount: 6,
  printedPages: {},
};
const list = [{ id: "source-1", title: "Owned paper", sourceCard: card, metadataVerified: false, pages: null }];
const lightSelect = { abstract: true, cardModel: true, cardProvider: true };
const detail = { abstract: "A study", cardModel: null, cardProvider: null };

function withDocument(document: { storagePath: string | null; extractionStatus: string; extractedText: string | null } | null) {
  return { ...detail, documentId: document ? "doc-1" : null, document };
}

const pagedText = [
  "[Page 3]", "", "Methods text.", "", "[Page 4]", "", "Results. " + quote, "",
  "[Page 5]", "", "Discussion.", "", "[Page 6]", "", "References.",
].join("\n");

beforeEach(() => findFirst.mockReset());

it("adds one scoped query for the fields missing from the project list", async () => {
  findFirst.mockResolvedValue(detail);
  await expect(readProjectContextSource("owner", "project-1", list, "source-1"))
    .resolves.toEqual({ ...list[0], ...detail });
  expect(findFirst).toHaveBeenCalledExactlyOnceWith({
    where: { id: "source-1", userId: "owner", projectId: "project-1" },
    select: lightSelect,
  });
});

it.each([
  { id: undefined }, { id: "other-project-source" }, { id: "another-owner-source" }, { id: ["source-1", "other"] },
])(
  "does not read inaccessible or ambiguous source parameters",
  async ({ id }) => {
    await expect(readProjectContextSource("owner", "project-1", list, id, "f-page")).resolves.toBeNull();
    expect(findFirst).not.toHaveBeenCalled();
  },
);

it("returns nothing if the source is no longer in the owned project", async () => {
  findFirst.mockResolvedValue(null);
  await expect(readProjectContextSource("owner", "project-1", list, "source-1")).resolves.toBeNull();
});

it("gives no reader for a finding when the owner-scoped query finds no source", async () => {
  findFirst.mockResolvedValue(null);
  await expect(readProjectContextSource("other-user", "project-1", list, "source-1", "f-page")).resolves.toBeNull();
  expect(findFirst.mock.calls[0][0].where).toEqual({ id: "source-1", userId: "other-user", projectId: "project-1" });
});

it.each([{ finding: "unknown" }, { finding: "f-none" }, { finding: ["f-page", "f-page"] }, { finding: undefined }])(
  "opens the source as today, with today's light query, when the finding does not resolve to a location ($finding)",
  async ({ finding }) => {
    findFirst.mockResolvedValue(detail);
    const result = await readProjectContextSource("owner", "project-1", list, "source-1", finding);
    expect(result).toEqual({ ...list[0], ...detail });
    expect(result).not.toHaveProperty("finding");
    expect(findFirst.mock.calls[0][0].select).toEqual(lightSelect);
  },
);

it("opens the PDF through the owner-checked file route at the finding's page", async () => {
  findFirst.mockResolvedValue(withDocument({ storagePath: "u/doc-1.pdf", extractionStatus: "READY", extractedText: pagedText }));
  const result = await readProjectContextSource("owner", "project-1", list, "source-1", "f-page");
  expect(findFirst.mock.calls[0][0]).toEqual({
    where: { id: "source-1", userId: "owner", projectId: "project-1" },
    select: {
      ...lightSelect, documentId: true,
      document: { select: { storagePath: true, extractionStatus: true, extractedText: true } },
    },
  });
  expect(result?.finding).toEqual({
    location: { findingId: "f-page", label: "PDF p. 4", quote, pdfPage: 4, section: null },
    reader: {
      kind: "pdf",
      fileUrl: "/api/uploads/documents/doc-1/file",
      // In case the PDF will not render: that page and the next, as text, with
      // the page markers turned into headings.
      fallbackText: "## Page 4\n\nResults. " + quote + "\n\n## Page 5\n\nDiscussion.",
    },
  });
  expect(result).not.toHaveProperty("document");
});

it("has no text fallback when the PDF's text is not ready", async () => {
  findFirst.mockResolvedValue(withDocument({ storagePath: "u/doc-1.pdf", extractionStatus: "INSUFFICIENT", extractedText: pagedText }));
  const result = await readProjectContextSource("owner", "project-1", list, "source-1", "f-page");
  expect(result?.finding?.reader).toEqual({ kind: "pdf", fileUrl: "/api/uploads/documents/doc-1/file", fallbackText: null });
});

it("opens stored text with no file in the text reader", async () => {
  const text = "## §1 Methods\n\nWe recruited.\n\n## §2 Results\n\n" + quote;
  findFirst.mockResolvedValue(withDocument({ storagePath: null, extractionStatus: "READY", extractedText: text }));
  const result = await readProjectContextSource("owner", "project-1", list, "source-1", "f-section");
  expect(result?.finding).toEqual({
    location: { findingId: "f-section", label: "§ §2 Results", quote, pdfPage: null, section: "§2 Results" },
    reader: { kind: "text", text },
  });
});

it.each([
  { case: "no document", document: null },
  { case: "text not ready", document: { storagePath: null, extractionStatus: "PENDING", extractedText: null } },
])("has no reader when there is no file and no readable text ($case)", async ({ document }) => {
  findFirst.mockResolvedValue(withDocument(document));
  const result = await readProjectContextSource("owner", "project-1", list, "source-1", "f-page");
  expect(result?.finding).toEqual({
    location: { findingId: "f-page", label: "PDF p. 4", quote, pdfPage: 4, section: null },
    reader: null,
  });
});
