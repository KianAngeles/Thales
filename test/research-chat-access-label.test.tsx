// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readResearchCard, storeResearchCard, type PaperCardRow, type PapersCard } from "@/src/features/research/domain/chat-reply";
import { ChatPapersCard } from "@/src/features/research/ui/chat-papers-card";
import { annotateResearchCards } from "@/src/features/research/server/chat-search";

// What a paper in a chat says it has, from the saved card to the screen. The
// abstract itself stays on the server, so the label has to be told of it.

const mocks = vi.hoisted(() => ({ sources: vi.fn(), fetch: vi.fn() }));
vi.mock("@/src/lib/db/client", () => ({ prisma: { researchSource: { findMany: mocks.sources } } }));
vi.mock("@/src/lib/config/env", () => ({ isProduction: false, env: { rateLimitHmacKey: "x".repeat(32) } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/src/features/research/actions/scholar", () => ({ attachScholarPdfAction: vi.fn() }));
vi.mock("@/src/features/documents/actions/pdf-upload", () => ({ startPdfUploadAction: vi.fn() }));
vi.mock("@/src/features/research/actions/source-cards", () => ({
  planMissingCardsAction: async () => ({ message: "x" }), generateNextMissingCardAction: vi.fn(),
}));

beforeEach(() => { mocks.sources.mockResolvedValue([]); vi.stubGlobal("fetch", mocks.fetch); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const paper = (extra: Partial<PaperCardRow>): PaperCardRow => ({
  key: "k", provider: "openalex", externalId: "W1", doi: "10.1000/sleep", title: "Sleep and recall", authors: [], year: 2020, publication: null,
  type: null, abstract: null, citedByCount: null, isOpenAccess: false, pdfUrl: null, landingUrl: null, ...extra,
});

/** The card as every route and page sends it: read from what was saved, then made ready. */
async function sent(row: PaperCardRow) {
  const saved = storeResearchCard({ kind: "papers", query: "sleep", filters: {}, results: [row], pages: [], failedProviders: [] });
  const [card] = await annotateResearchCards("sam", "p1", [readResearchCard(saved)!]);
  return JSON.parse(JSON.stringify(card)) as PapersCard;
}

const LABELS = /^(Abstract only|Metadata only|Full text available|Free to read.*|Open PDF.*)$/;
const label = () => screen.getByText(LABELS).textContent;

it.each([
  ["a long abstract", "Abstract only"],
  [null, "Metadata only"],
])("says what a paper with the abstract %j has, before and after it is added", async (abstract, expected) => {
  const card = await sent(paper({ abstract }));
  expect(JSON.stringify(card)).not.toContain("a long abstract");
  render(<ChatPapersCard card={card} projectId="p1" sessionId="s1" messageId="m1" />);
  expect(label()).toBe(expected);

  mocks.fetch.mockResolvedValue(new Response(JSON.stringify({ results: [{ key: "k", status: "added", sourceId: "new", pdf: "none" }] })));
  fireEvent.click(screen.getByRole("checkbox", { name: /Sleep and recall/ }));
  fireEvent.click(screen.getByRole("button", { name: "Add 1 to project" }));
  await screen.findByText("1 added");
  expect(label()).toBe(expected);
});

it("says the same of a paper whose PDF couldn't be saved", async () => {
  const card = await sent(paper({ abstract: "a long abstract", pdfUrl: "https://journals.example.org/1.pdf", pdfReuseLicense: "cc-by" }));
  render(<ChatPapersCard card={card} projectId="p1" sessionId="s1" messageId="m1" />);
  expect(label()).toBe("Open PDF · we'll try to save it");

  mocks.fetch.mockResolvedValue(new Response(JSON.stringify({ results: [{ key: "k", status: "added", sourceId: "new", pdf: "failed" }] })));
  fireEvent.click(screen.getByRole("checkbox", { name: /Sleep and recall/ }));
  fireEvent.click(screen.getByRole("button", { name: "Add 1 to project" }));
  await screen.findByText("1 added");
  expect(label()).toBe("Abstract only");
});

it("keeps the flag out of the saved card, as the abstract is there", async () => {
  const card = await sent(paper({ abstract: "a long abstract" }));
  const again = storeResearchCard(card);
  expect(again).not.toContain("hasAbstract");
});
