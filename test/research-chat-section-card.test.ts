import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  sections: vi.fn(),
  sources: vi.fn(),
  messages: vi.fn(),
  project: vi.fn(),
  draftSection: vi.fn(),
  preferences: vi.fn(),
  annotate: vi.fn(),
}));

vi.mock("@/src/lib/db/client", () => ({
  prisma: {
    researchSection: { findMany: mocks.sections },
    researchSource: { findMany: mocks.sources },
    chatMessage: { findMany: mocks.messages },
    researchProject: { findFirst: mocks.project },
  },
}));
vi.mock("@/src/features/research/server/section-draft", () => ({ readDraftSection: mocks.draftSection }));
vi.mock("@/src/features/settings/server/read", () => ({ readPreferences: mocks.preferences }));
vi.mock("@/src/features/research/server/chat-search", () => ({ annotateResearchCards: mocks.annotate }));
// The real pricing, watched: what the card is priced with.
vi.mock("@/src/features/research/server/draft-assist", async () => {
  const actual = await vi.importActual<typeof import("@/src/features/research/server/draft-assist")>(
    "@/src/features/research/server/draft-assist",
  );
  return { ...actual, describeSectionAssist: vi.fn(actual.describeSectionAssist) };
});

import { storeResearchCard, type SectionCard } from "@/src/features/research/domain/chat-reply";
import { EMPTY_SOURCE_CARD } from "@/src/features/research/domain/source-card";
import { describeSectionAssist } from "@/src/features/research/server/draft-assist";
import {
  annotateSectionCards,
  isUsablePart,
  pickSourcesForSectionCard,
  type LiveSectionCard,
} from "@/src/features/research/server/chat-section-card";

const card = (over: Partial<SectionCard> = {}): SectionCard => ({
  kind: "section", sectionId: "p1", candidateIds: [], missingPart: null, pickedSourceIds: [], format: null, outcome: null, ...over,
});
const source = (id: string, over: Record<string, unknown> = {}) => ({
  id, title: "Paper " + id, authors: null, year: 2020, publication: null, access: "FULL_TEXT", state: "READ",
  sourceCard: { ...EMPTY_SOURCE_CARD, objective: "o", findings: [{ claim: "c", pageRef: null }] }, cardPartialRead: false,
  position: 0, cardEditedAt: null, document: { extractionStatus: "READY" }, relevance: null, exclusionReason: null, ...over,
});
const part = (id: string, over: Record<string, unknown> = {}) => ({
  id, projectId: "proj", parentId: "ch1", slot: "significance", title: "Significance of the Study", format: null, formatOptions: null,
  assistMode: "COACH", parent: { title: "Introduction" }, sources: [] as unknown[], ...over,
});
const live = (result: (LiveSectionCard | undefined)[], index = 0) => result[index]!.live;
const ready = (result: (LiveSectionCard | undefined)[], index = 0) => {
  const view = live(result, index);
  if (view.state !== "ready") throw new Error("expected ready, got " + view.state);
  return view;
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.sections.mockResolvedValue([part("p1")]);
  mocks.sources.mockResolvedValue([]);
  mocks.preferences.mockResolvedValue({ researchDraftMode: "up_to_draft" });
  mocks.project.mockResolvedValue({ researchQuestion: "Does sleep help memory?", field: null, level: "UNDERGRADUATE", paperType: "IMRAD" });
  mocks.draftSection.mockResolvedValue({
    id: "p1", projectId: "proj", title: "Significance of the Study", slot: "significance", wordTarget: null, brief: null,
    studentContent: "", chapter: { title: "Introduction", slot: "introduction" }, format: null, beneficiaries: [],
  });
});

it("gives a no-text row the paper's page: its own link, else its DOI, and never an unsafe link", async () => {
  const bare = { sourceCard: null, document: null };
  mocks.sections.mockResolvedValue([part("p1", { sources: [
    source("own", { ...bare, url: "https://example.org/p", doi: "10.1000/x" }),
    source("doi", { ...bare, url: null, doi: "https://doi.org/10.1000/ABC" }),
    source("bad", { ...bare, url: "javascript:alert(1)", doi: null }),
    source("read", { url: "https://example.org/r", doi: null }),
  ] })]);
  const view = ready(await annotateSectionCards("u", "proj", [card()]));
  expect(view.assigned.map((row) => [row.id, "url" in row ? row.url : undefined])).toEqual([
    ["own", "https://example.org/p"], ["doi", "https://doi.org/10.1000/abc"], ["bad", undefined], ["read", undefined],
  ]);
  expect(mocks.sections.mock.calls[0][0].select.sources.select).toMatchObject({ url: true, doi: true });
});

describe("pickSourcesForSectionCard", () => {
  const papersCard = "\u001eresearch-chat:card\n" + JSON.stringify({ kind: "papers", query: "q", filters: {}, results: [], pages: [], failedProviders: [] });
  const at = (minutes: number) => new Date(Date.UTC(2026, 11, 7, 12, minutes));
  let all: { id: string; content: string; createdAt: Date }[] = [];
  beforeEach(() => {
    // Newest first, honouring `take` the way the database would.
    mocks.messages.mockImplementation(async ({ take }: { take: number }) => all.slice(0, take));
    mocks.annotate.mockResolvedValue([{
      kind: "papers",
      results: ["a", "b", "c", "old"].map((id) => ({ projectMatch: { kind: "same", sourceId: id, needsCard: false } })).concat([{ projectMatch: { kind: "similar", sourceId: "sim", needsCard: false } }]),
    }]);
    mocks.sources.mockResolvedValue([
      { id: "a", createdAt: at(11) }, { id: "b", createdAt: at(12) }, { id: "c", createdAt: at(13) }, { id: "old", createdAt: at(1) },
    ]);
  });

  it("returns the papers added after the newest papers card two messages back, not ones already in the project", async () => {
    all = [{ id: "n2", content: "x", createdAt: at(15) }, { id: "n1", content: "y", createdAt: at(14) }, { id: "papers", content: papersCard, createdAt: at(10) }];
    expect(await pickSourcesForSectionCard("u", "proj", "s", at(20))).toEqual(["a", "b", "c"]);
  });

  it("finds nothing when the papers card is more than ten messages back", async () => {
    all = [...Array.from({ length: 11 }, (_, i) => ({ id: "m" + i, content: "t", createdAt: at(30 - i) })), { id: "papers", content: papersCard, createdAt: at(10) }];
    expect(await pickSourcesForSectionCard("u", "proj", "s", at(40))).toEqual([]);
    expect(mocks.messages).toHaveBeenCalledWith(expect.objectContaining({ take: 10 }));
    expect(mocks.sources).not.toHaveBeenCalled();
  });

  it("is scoped to the owner's session in this project", async () => {
    all = [];
    await pickSourcesForSectionCard("u", "proj", "s", at(20));
    expect(mocks.messages.mock.calls[0][0].where).toMatchObject({ sessionId: "s", session: { userId: "u", researchProjectId: "proj" } });
  });
});

describe("annotateSectionCards", () => {
  it("passes non-section cards and gaps through untouched", async () => {
    const result = await annotateSectionCards("u", "proj", [undefined]);
    expect(result).toEqual([undefined]);
    expect(mocks.sections).not.toHaveBeenCalled();
  });

  it("reads a deleted part as removed", async () => {
    mocks.sections.mockResolvedValue([]);
    expect(live(await annotateSectionCards("u", "proj", [card()]))).toEqual({ state: "removed" });
  });

  it("reads a part from another project, or a chapter, as removed", async () => {
    mocks.sections.mockResolvedValue([part("p1", { projectId: "other" })]);
    expect(live(await annotateSectionCards("u", "proj", [card()]))).toEqual({ state: "removed" });
    mocks.sections.mockResolvedValue([part("p1", { parentId: null })]);
    expect(live(await annotateSectionCards("u", "proj", [card()]))).toEqual({ state: "removed" });
    expect(isUsablePart(part("p1"), "proj")).toBe(true);
    expect(isUsablePart(null, "proj")).toBe(false);
    expect(isUsablePart(part("p1", { projectId: "x" }), "proj")).toBe(false);
    expect(isUsablePart(part("p1", { parentId: null }), "proj")).toBe(false);
  });

  it("shows the parts to choose from, with chapter titles, when the request was ambiguous", async () => {
    mocks.sections.mockResolvedValue([part("a", { title: "Scope", parent: { title: "Introduction" } }), part("b", { title: "Scope", parent: { title: "Methods" } })]);
    const view = live(await annotateSectionCards("u", "proj", [card({ sectionId: null, candidateIds: ["a", "b", "gone"] })]));
    expect(view).toEqual({ state: "choose", candidates: [
      { id: "a", title: "Scope", chapterTitle: "Introduction" }, { id: "b", title: "Scope", chapterTitle: "Methods" },
    ] });
  });

  it("names the chapter a missing part would go in", async () => {
    mocks.sections.mockResolvedValue([part("ch", { parentId: null, slot: "introduction", title: "Introduction", parent: null })]);
    const missingPart = { slot: "significance", title: "Significance of the Study", chapterSlot: "introduction" };
    expect(live(await annotateSectionCards("u", "proj", [card({ sectionId: null, missingPart })]))).toEqual({
      state: "missing", chapterId: "ch", chapterTitle: "Introduction", chapters: [{ id: "ch", title: "Introduction" }], hasResearchQuestion: true,
    });
    expect(mocks.sections.mock.calls[0][0].where.OR).toContainEqual({ parentId: null });
    // The template's chapter is gone: the card offers the project's other chapters.
    mocks.sections.mockResolvedValue([part("m", { parentId: null, slot: "methods", title: "Methods", parent: null })]);
    mocks.project.mockResolvedValue({ researchQuestion: null, field: null, level: "UNDERGRADUATE", paperType: "THESIS" });
    expect(live(await annotateSectionCards("u", "proj", [card({ sectionId: null, missingPart })]))).toEqual({
      state: "missing", chapterId: null, chapterTitle: null, chapters: [{ id: "m", title: "Methods" }], hasResearchQuestion: false,
    });
  });

  it("says a project with no sections has no outline yet, never that the part was removed", async () => {
    const missingPart = { slot: "significance", title: "Significance of the Study", chapterSlot: "introduction" };
    mocks.sections.mockResolvedValue([]);
    expect(live(await annotateSectionCards("u", "proj", [card({ sectionId: null, missingPart })]))).toEqual({ state: "no-outline", hasResearchQuestion: true });
    mocks.project.mockResolvedValue({ researchQuestion: "  ", field: null, level: "UNDERGRADUATE", paperType: "THESIS" });
    expect(live(await annotateSectionCards("u", "proj", [card({ sectionId: null, missingPart })]))).toEqual({ state: "no-outline", hasResearchQuestion: false });
  });

  it("re-resolves a stored missing part once the project has it: the card becomes that part", async () => {
    const missingPart = { slot: "significance", title: "Significance of the Study", chapterSlot: "introduction" };
    mocks.sections.mockResolvedValue([
      part("ch", { parentId: null, slot: "introduction", title: "Introduction", parent: null }),
      part("elsewhere", { parentId: "ch2", parent: { title: "Methods", slot: "methods" } }),
      part("sig", { parentId: "ch", parent: { title: "Introduction", slot: "introduction" } }),
    ]);
    const [resolved] = await annotateSectionCards("u", "proj", [card({ sectionId: null, missingPart })]);
    expect(resolved!.live).toMatchObject({ state: "ready", part: { id: "sig", title: "Significance of the Study" } });
    expect(resolved).toMatchObject({ sectionId: "sig", missingPart: null });
    // Parts are looked up by the missing slot, and by its title for a part added by name.
    expect(mocks.sections.mock.calls[0][0].where.OR).toContainEqual({ parentId: { not: null }, slot: { in: ["significance"] } });
    expect(mocks.sections.mock.calls[0][0].where.OR).toContainEqual({ parentId: { not: null }, title: { in: ["Significance of the Study"] } });
    // With the template's chapter gone, the part added by its title.
    mocks.sections.mockResolvedValue([part("custom", { slot: "significance-of-the-study-1a2b", parentId: "m", parent: { title: "Opening", slot: "opening" } })]);
    expect(live(await annotateSectionCards("u", "proj", [card({ sectionId: null, missingPart })]))).toMatchObject({ state: "ready", part: { id: "custom" } });
  });

  it("lists the part, its formats and its assigned sources, with read marked", async () => {
    mocks.sections.mockResolvedValue([part("p1", { sources: [source("r"), source("n", { sourceCard: null, access: "METADATA_ONLY", document: null })] })]);
    const view = ready(await annotateSectionCards("u", "proj", [card()]));
    expect(view.part).toMatchObject({ id: "p1", title: "Significance of the Study", chapterTitle: "Introduction", slot: "significance", assistMode: "COACH" });
    expect(view.part.formats.length).toBeGreaterThan(0);
    expect(view.assigned).toEqual([{ id: "r", title: "Paper r", state: "read" }, { id: "n", title: "Paper n", state: "no-text" }]);
    expect(view.assist?.offered.every((mode) => mode.available)).toBe(true);
    // What reading one paper costs, for its "Read it" button.
    expect(view.readCredits).toBeGreaterThan(0);
  });

  it("marks a paper with full text but no card as unread, never as reading: nothing on the server is running", async () => {
    mocks.sources.mockResolvedValue([source("done"), source("wait", { sourceCard: null })]);
    mocks.sections.mockResolvedValue([part("p1", { sources: [source("a-wait", { sourceCard: null, state: "TO_READ" })] })]);
    const view = ready(await annotateSectionCards("u", "proj", [card({ pickedSourceIds: ["done", "wait"] })]));
    expect(view.picked.map(({ id, state }) => [id, state])).toEqual([["done", "read"], ["wait", "unread"]]);
    expect(view.assigned).toEqual([{ id: "a-wait", title: "Paper a-wait", state: "unread" }]);
    expect(view.assist).not.toHaveProperty("waitingCount");
    // The read pick alone makes Structure and Draft available.
    const byMode = Object.fromEntries(view.assist!.offered.map((mode) => [mode.mode, mode.available]));
    expect(byMode).toEqual({ COACH: true, STRUCTURE: true, DRAFT: true });
  });

  it("marks a picked paper with a card but not marked read as unmarked: not priced, not waiting, still offered Coach", async () => {
    mocks.sources.mockResolvedValue([source("tbd", { state: "TO_READ", relevance: 2 })]);
    mocks.sections.mockResolvedValue([part("p1", { sources: [source("tbd2", { state: "READING", exclusionReason: "Old note" })] })]);
    const view = ready(await annotateSectionCards("u", "proj", [card({ pickedSourceIds: ["tbd"] })]));
    // Its triage as stored, so "Mark read" posts what the Sources tab's form would.
    expect(view.picked).toEqual([{ id: "tbd", title: "Paper tbd", state: "unmarked", triage: { relevance: 2, exclusionReason: "" } }]);
    expect(view.assigned).toEqual([{ id: "tbd2", title: "Paper tbd2", state: "unmarked", triage: { relevance: null, exclusionReason: "Old note" } }]);
    expect(view.assist?.offered.find((mode) => mode.mode === "STRUCTURE")).toMatchObject({ available: false, reason: "no-sources" });
  });

  it("never calls a carded paper without full text unmarked: Mark read could not make it count", async () => {
    mocks.sources.mockResolvedValue([
      source("abs-tbd", { access: "ABSTRACT_ONLY", state: "TO_READ", document: { extractionStatus: "FAILED" } }),
      source("abs-read", { access: "ABSTRACT_ONLY", state: "READ", document: null }),
      source("gone-pdf", { access: "METADATA_ONLY", state: "READ", document: null }),
    ]);
    const view = ready(await annotateSectionCards("u", "proj", [card({ pickedSourceIds: ["abs-tbd", "abs-read", "gone-pdf"] })]));
    expect(view.picked).toEqual([
      { id: "abs-tbd", title: "Paper abs-tbd", state: "no-text" },
      { id: "abs-read", title: "Paper abs-read", state: "no-text" },
      { id: "gone-pdf", title: "Paper gone-pdf", state: "no-text" },
    ]);
  });

  it("shows a paper the student excluded as excluded, never unmarked, and carries no triage", async () => {
    mocks.sources.mockResolvedValue([source("ex", { state: "EXCLUDED", exclusionReason: "Off topic" })]);
    mocks.sections.mockResolvedValue([part("p1", { sources: [source("ex2", { state: "EXCLUDED", exclusionReason: "Duplicate" })] })]);
    const view = ready(await annotateSectionCards("u", "proj", [card({ pickedSourceIds: ["ex"] })]));
    expect(view.picked).toEqual([{ id: "ex", title: "Paper ex", state: "excluded" }]);
    expect(view.assigned).toEqual([{ id: "ex2", title: "Paper ex2", state: "excluded" }]);
    expect(view.assist?.offered.find((mode) => mode.mode === "STRUCTURE")?.available).toBe(false);
  });

  it("counts a paper the student has since marked read: Structure offered and priced, no triage carried", async () => {
    mocks.sources.mockResolvedValue([source("tbd", { state: "TO_READ" })]);
    const before = ready(await annotateSectionCards("u", "proj", [card({ pickedSourceIds: ["tbd"] })]));
    expect(before.assist?.offered.find((mode) => mode.mode === "STRUCTURE")?.available).toBe(false);
    mocks.sources.mockResolvedValue([source("tbd", { state: "READ" })]);
    const after = ready(await annotateSectionCards("u", "proj", [card({ pickedSourceIds: ["tbd"] })]));
    expect(after.picked).toEqual([{ id: "tbd", title: "Paper tbd", state: "read" }]);
    expect(after.assist?.offered.find((mode) => mode.mode === "STRUCTURE")?.available).toBe(true);
    expect(after.assist?.holds.STRUCTURE).toBeGreaterThan(0);
  });

  it("shows a paper whose extraction never finished, or failed, as having no full text", async () => {
    mocks.sources.mockResolvedValue([source("pend", { sourceCard: null, access: "METADATA_ONLY", document: { extractionStatus: "PENDING" } }), source("fail", { sourceCard: null, access: "METADATA_ONLY", document: { extractionStatus: "FAILED" } })]);
    const view = ready(await annotateSectionCards("u", "proj", [card({ pickedSourceIds: ["pend", "fail"] })]));
    expect(view.picked.map(({ id, state }) => [id, state])).toEqual([["pend", "no-text"], ["fail", "no-text"]]);
  });

  it("marks a picked paper with no text, and one deleted since, and prices neither", async () => {
    mocks.sources.mockResolvedValue([source("bare", { sourceCard: null, access: "METADATA_ONLY", document: null })]);
    const view = ready(await annotateSectionCards("u", "proj", [card({ pickedSourceIds: ["bare", "gone"] })]));
    expect(view.picked.map(({ id, state }) => [id, state])).toEqual([["bare", "no-text"], ["gone", "removed"]]);
    expect(view.assist?.offered.find((mode) => mode.mode === "STRUCTURE")).toMatchObject({ available: false, reason: "no-sources" });
  });

  it("prices the pack after assignment: assigned plus read picks", async () => {
    mocks.sections.mockResolvedValue([part("p1")]);
    mocks.sources.mockResolvedValue([source("done")]);
    const withPick = ready(await annotateSectionCards("u", "proj", [card({ pickedSourceIds: ["done"] })]));
    expect(withPick.assist?.offered.find((mode) => mode.mode === "STRUCTURE")?.available).toBe(true);
    expect(withPick.assist?.holds.DRAFT).toBeGreaterThan(0);
    const without = ready(await annotateSectionCards("u", "proj", [card()]));
    expect(without.assist?.offered.find((mode) => mode.mode === "STRUCTURE")?.available).toBe(false);
  });

  it("prices only the newest card with no outcome", async () => {
    const run = card({ outcome: { status: "written", mode: "DRAFT", sectionId: "p1", at: "t" } });
    const result = await annotateSectionCards("u", "proj", [card(), run, card()]);
    expect(ready(result, 0).assist).toBeNull();
    expect(ready(result, 1).assist).toBeNull();
    expect(ready(result, 2).assist).not.toBeNull();
    expect(mocks.draftSection).toHaveBeenCalledTimes(1);
  });

  it("makes one batch of reads for many cards", async () => {
    mocks.sections.mockResolvedValue([part("p1"), part("p2"), part("p3")]);
    mocks.sources.mockResolvedValue([source("a")]);
    const cards = [card({ sectionId: "p1", pickedSourceIds: ["a"] }), card({ sectionId: "p2", pickedSourceIds: ["a"] }), card({ sectionId: "p3" }), undefined];
    const result = await annotateSectionCards("u", "proj", cards);
    expect(result).toHaveLength(4);
    expect(mocks.sections).toHaveBeenCalledTimes(1);
    expect(mocks.sources).toHaveBeenCalledTimes(1);
    expect(mocks.project).toHaveBeenCalledTimes(1);
    expect(mocks.preferences).toHaveBeenCalledTimes(1);
    expect(mocks.sections.mock.calls[0][0].where).toMatchObject({ userId: "u", projectId: "proj" });
    expect(mocks.sources.mock.calls[0][0].where).toMatchObject({ userId: "u", projectId: "proj", id: { in: ["a"] } });
  });

  it("shows the part's own saved format, not the format the request named", async () => {
    mocks.sections.mockResolvedValue([part("p1", { format: "per-beneficiary" })]);
    const view = ready(await annotateSectionCards("u", "proj", [card({ format: "paragraphs" })]));
    expect(view.part.format).toBe("per-beneficiary");
    // Nothing saved: the slot's default.
    mocks.sections.mockResolvedValue([part("p1")]);
    expect(ready(await annotateSectionCards("u", "proj", [card({ format: "paragraphs" })])).part.format).toBe("per-beneficiary");
  });

  it("keeps the saved beneficiaries even when the card's format names nobody", async () => {
    mocks.sections.mockResolvedValue([part("p1", { format: "per-beneficiary", formatOptions: { beneficiaries: ["Teachers", "Parents"] } })]);
    expect(ready(await annotateSectionCards("u", "proj", [card({ format: "paragraphs" })])).part.beneficiaries).toEqual(["Teachers", "Parents"]);
    mocks.sections.mockResolvedValue([part("p1", { format: "paragraphs", formatOptions: { beneficiaries: ["Teachers"] } })]);
    expect(ready(await annotateSectionCards("u", "proj", [card()])).part.beneficiaries).toEqual(["Teachers"]);
  });

  it("prices the card with the format it will run: the request's when the part offers it, else the saved one", async () => {
    const pricedFormat = () => vi.mocked(describeSectionAssist).mock.lastCall![1].format?.key;
    mocks.sections.mockResolvedValue([part("p1", { format: "per-beneficiary", formatOptions: { beneficiaries: ["Teachers"] } })]);
    mocks.draftSection.mockResolvedValue({
      id: "p1", projectId: "proj", title: "Significance of the Study", slot: "significance", wordTarget: null, brief: null,
      studentContent: "", chapter: { title: "Introduction", slot: "introduction" },
      format: { key: "per-beneficiary", label: "Per beneficiary", instruction: "x", needsBeneficiaries: true }, beneficiaries: ["Teachers"],
    });
    await annotateSectionCards("u", "proj", [card({ format: "paragraphs" })]);
    expect(pricedFormat()).toBe("paragraphs");
    expect(vi.mocked(describeSectionAssist).mock.lastCall![1].beneficiaries).toEqual([]);
    // A format from another slot is not offered: the saved one, with its groups.
    await annotateSectionCards("u", "proj", [card({ format: "funnel" })]);
    expect(pricedFormat()).toBe("per-beneficiary");
    expect(vi.mocked(describeSectionAssist).mock.lastCall![1].beneficiaries).toEqual(["Teachers"]);
  });

  it("lists a missing part's chapters in outline order, so the first chapter is preselected", async () => {
    const chapter = (id: string, slot: string, title: string, order: number) =>
      ({ ...part(id, { parentId: null, slot, title, parent: null }), order });
    const rows = [chapter("c3", "results", "Results", 2), chapter("c1", "introduction-x", "Opening", 0), chapter("c2", "methods", "Methods", 1)];
    // Honours orderBy the way the database would.
    mocks.sections.mockImplementation(async ({ orderBy }: { orderBy?: unknown }) =>
      orderBy ? [...rows].sort((a, b) => a.order - b.order) : rows);
    const missingPart = { slot: "significance", title: "Significance of the Study", chapterSlot: "introduction" };
    const view = live(await annotateSectionCards("u", "proj", [card({ sectionId: null, missingPart })]));
    expect(view).toMatchObject({ state: "missing", chapterId: null });
    expect(view.state === "missing" && view.chapters.map(({ id }) => id)).toEqual(["c1", "c2", "c3"]);
  });

  it("stores nothing from the live view", () => {
    expect(storeResearchCard({ ...card(), live: { state: "removed" } } as never)).not.toContain("live");
  });
});
