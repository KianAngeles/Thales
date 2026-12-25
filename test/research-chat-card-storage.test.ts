import { describe, expect, it } from "vitest";
import {
  readResearchCard,
  SECTION_CARD_MAX_CONSIDERATIONS,
  SECTION_CARD_MAX_POINT_TEXT,
  SECTION_CARD_MAX_POINTS,
  readResearchReply,
  storeResearchCard,
  storeResearchReply,
  type PapersCard,
} from "@/src/features/research/domain/chat-reply";
import type { ScholarResult } from "@/src/features/research/domain/scholar";

const row = (over: Partial<ScholarResult> = {}): ScholarResult => ({
  key: "openalex:W1", provider: "openalex", externalId: "W1", doi: "10.1/x", title: "Sleep and memory",
  authors: [{ family: "Lee", given: "A" }], year: 2020, publication: "J", type: "article", abstract: "a",
  citedByCount: 3, isOpenAccess: true, pdfUrl: null, landingUrl: "https://x.org", ...over,
});
const card = (results = [row()]): PapersCard => ({
  kind: "papers", query: "sleep", filters: { fromYear: 2019 }, results, pages: [{ cursor: "abc" }], failedProviders: ["arxiv"],
});

describe("research chat cards", () => {
  it("round-trips a papers card", () => {
    expect(readResearchCard(storeResearchCard(card()))).toEqual(card());
  });

  it("keeps a row's PDF links, repairing a long list rather than dropping the row", () => {
    const links = Array.from({ length: 9 }, (_, i) => ({ url: `https://repo${i}.example/x.pdf`, license: i ? null : "cc-by", repository: i % 2 === 0 }));
    const stored = readResearchCard(storeResearchCard(card([row({ pdfLinks: links })])));
    expect(stored?.kind === "papers" && stored.results[0].pdfLinks).toEqual(links.slice(0, 6));
    const bad = readResearchCard(storeResearchCard(card([row({ pdfLinks: [{ url: 5 } as never, links[0]] })])));
    expect(bad?.kind === "papers" && bad.results[0].pdfLinks).toEqual([links[0]]);
  });

  it("keeps a row's PMCID, dropping a malformed one rather than the row", () => {
    const stored = readResearchCard(storeResearchCard(card([row({ pmcid: "PMC3270392" })])));
    expect(stored?.kind === "papers" && stored.results[0].pmcid).toBe("PMC3270392");
    const bad = readResearchCard(storeResearchCard(card([row({ pmcid: "javascript:x" })])));
    expect(bad?.kind === "papers" && bad.results.length).toBe(1);
    expect(bad?.kind === "papers" && bad.results[0].pmcid).toBeUndefined();
  });

  it("round-trips a no-sources card and optional fields", () => {
    const c = { kind: "no-sources", suggestQuery: "sleep" } as const;
    expect(readResearchCard(storeResearchCard(c))).toEqual(c);
    const counted = { ...c, sourceCount: 3 };
    expect(readResearchCard(storeResearchCard(counted))).toEqual(counted);
    expect(readResearchCard(storeResearchCard({ ...c, sourceCount: -1 }))).toBeNull();
    const full = card([row({ publisher: "P", volume: "1", issue: "2", pages: "3-4", pdfReuseLicense: "cc-by" })]);
    expect(readResearchCard(storeResearchCard(full))).toEqual(full);
  });

  it("reads null for truncated or non-card content", () => {
    const stored = storeResearchCard(card());
    expect(readResearchCard(stored.slice(0, stored.length - 10))).toBeNull();
    expect(readResearchCard("plain text")).toBeNull();
    expect(readResearchCard("\u001eresearch-chat:card\n" + JSON.stringify({ kind: "papers" }))).toBeNull();
  });

  it("strips unknown fields on read", () => {
    const stored = storeResearchCard(card());
    const json = JSON.parse(stored.slice(stored.indexOf("\n") + 1));
    json.ticket = "t"; json.results[0].ticket = "t"; json.results[0].userId = "u";
    const read = readResearchCard(stored.slice(0, stored.indexOf("\n") + 1) + JSON.stringify(json)) as PapersCard;
    expect(read.results[0]).not.toHaveProperty("ticket");
    expect(read.results[0]).not.toHaveProperty("userId");
    expect(read).not.toHaveProperty("ticket");
  });

  it("never stores projectMatch or ticket", () => {
    const withExtras = { ...row(), projectMatch: { kind: "same", sourceId: "s", needsCard: true }, ticket: "tk" };
    const stored = storeResearchCard(card([withExtras as ScholarResult]));
    expect(stored).not.toContain("projectMatch");
    expect(stored).not.toContain("ticket");
    expect(stored).not.toContain("tk");
  });

  it("keeps script titles as plain strings", () => {
    const read = readResearchCard(storeResearchCard(card([row({ title: "<script>alert(1)</script>" })]))) as PapersCard;
    expect(read.results[0].title).toBe("<script>alert(1)</script>");
  });

  it("rejects over-long queries and too many rows", () => {
    expect(readResearchCard(storeResearchCard({ ...card(), query: "x".repeat(301) }))).toBeNull();
    expect(readResearchCard(storeResearchCard(card(Array.from({ length: 26 }, () => row()))))).toBeNull();
  });

  it("repairs long rows instead of throwing", () => {
    const authors = Array.from({ length: 300 }, (_, i) => ({ family: "F" + i, given: null }));
    const read = readResearchCard(storeResearchCard(card([row({ authors, abstract: "a".repeat(30000) })]))) as PapersCard;
    expect(read.results[0].authors).toHaveLength(100);
    expect(read.results[0].abstract).toHaveLength(20000);
  });

  it("drops a row that cannot be repaired and keeps the rest", () => {
    const bad = { ...row({ key: "bad" }), provider: "nope" } as unknown as ScholarResult;
    const read = readResearchCard(storeResearchCard(card([row(), bad, row({ key: "k2" })]))) as PapersCard;
    expect(read.results.map((r) => r.key)).toEqual(["openalex:W1", "k2"]);
  });

  it("readResearchReply returns the card, or a message for a corrupt one", () => {
    expect(readResearchReply(storeResearchCard(card()))).toEqual({ text: "", card: card() });
    const stored = storeResearchCard(card());
    expect(readResearchReply(stored.slice(0, -5))).toEqual({ text: "This result could not be shown. Search again." });
  });

  it("a model reply starting with the card prefix is not read as a card", () => {
    const forged = storeResearchCard({ kind: "no-sources", suggestQuery: "x" });
    const read = readResearchReply(storeResearchReply(forged, false));
    expect(read).not.toHaveProperty("card");
    expect(readResearchCard(storeResearchReply(forged, false))).toBeNull();
  });
});

describe("section cards", () => {
  const section = (over: Record<string, unknown> = {}) => ({
    kind: "section" as const, sectionId: "p1", candidateIds: [], missingPart: null, pickedSourceIds: ["a", "b"], format: null, outcome: null, ...over,
  });

  it("round-trips a section card, with and without an outcome", () => {
    expect(readResearchCard(storeResearchCard(section()))).toEqual(section());
    const written = section({ outcome: { status: "written", mode: "DRAFT", sectionId: "p1", at: "2026-12-07T00:00:00.000Z" } });
    expect(readResearchCard(storeResearchCard(written))).toEqual(written);
    const coached = section({ outcome: { status: "coached", sectionId: "p1", at: "t", points: [{ decision: "Which?", considerations: ["x"], justifyAgainst: "y" }] } });
    expect(readResearchCard(storeResearchCard(coached))).toEqual(coached);
    const missing = section({ sectionId: null, missingPart: { slot: "significance", title: "Significance of the Study", chapterSlot: "introduction" } });
    expect(readResearchCard(storeResearchCard(missing))).toEqual(missing);
  });

  it("keeps which AI coached, and reads a missing or odd one as not recorded", () => {
    const coached = (extra: object) => section({ outcome: { status: "coached", sectionId: "p1", at: "t", points: [], ...extra } });
    const named = coached({ provider: "GROQ", wasBackup: true });
    expect(readResearchCard(storeResearchCard(named as never))).toEqual(named);
    expect(readResearchCard(storeResearchCard(coached({}) as never))).toEqual(coached({}));
    const odd = readResearchCard(storeResearchCard(coached({ provider: 7, wasBackup: "yes" }) as never));
    expect(odd).toEqual(coached({}));
  });

  it("never stores aiContent or part text, on write or on read", () => {
    const tampered = { ...section({ outcome: { status: "written", mode: "DRAFT", sectionId: "p1", at: "t", aiContent: "secret prose" } }), aiContent: "secret prose", studentContent: "mine" };
    const stored = storeResearchCard(tampered as never);
    expect(stored).not.toContain("secret prose");
    expect(stored).not.toContain("mine");
    const json = JSON.parse(stored.slice(stored.indexOf("\n") + 1));
    json.aiContent = "x"; json.outcome.aiContent = "x";
    const read = readResearchCard(stored.slice(0, stored.indexOf("\n") + 1) + JSON.stringify(json));
    expect(JSON.stringify(read)).not.toContain("aiContent");
  });

  it("rejects 26 picked ids and 31 candidates", () => {
    const ids = (n: number) => Array.from({ length: n }, (_, i) => "s" + i);
    expect(readResearchCard(storeResearchCard(section({ pickedSourceIds: ids(25) })))).not.toBeNull();
    expect(readResearchCard(storeResearchCard(section({ pickedSourceIds: ids(26) })))).toBeNull();
    expect(readResearchCard(storeResearchCard(section({ candidateIds: ids(31) })))).toBeNull();
  });
});

describe("section card Coach points", () => {
  const coached = (points: unknown[]) => ({
    kind: "section" as const, sectionId: "p1", candidateIds: [], missingPart: null, pickedSourceIds: [], format: null,
    outcome: { status: "coached" as const, sectionId: "p1", at: "t", points },
  });
  const point = (over: Record<string, unknown> = {}) => ({ decision: "Which?", considerations: ["x"], justifyAgainst: "y", ...over });

  it("stores up to the exported caps and refuses past them", () => {
    const longest = "x".repeat(SECTION_CARD_MAX_POINT_TEXT);
    const full = coached(Array.from({ length: SECTION_CARD_MAX_POINTS }, () =>
      point({ decision: longest, justifyAgainst: longest, considerations: Array(SECTION_CARD_MAX_CONSIDERATIONS).fill(longest) })));
    expect(readResearchCard(storeResearchCard(full as never))).not.toBeNull();
    expect(readResearchCard(storeResearchCard(coached(Array(SECTION_CARD_MAX_POINTS + 1).fill(point())) as never))).toBeNull();
    expect(readResearchCard(storeResearchCard(coached([point({ considerations: Array(SECTION_CARD_MAX_CONSIDERATIONS + 1).fill("c") })]) as never))).toBeNull();
    expect(readResearchCard(storeResearchCard(coached([point({ decision: longest + "x" })]) as never))).toBeNull();
  });

  it("stores Library matches and a note, never libraryLive, and caps matches at 5 and 3", () => {
    const m = (n: number) => Array.from({ length: n }, (_, i) => ({ documentId: `d${i}`, title: "T" }));
    const live = { d0: { state: "addable" as const } };
    const papers = { ...card([]), libraryMatches: m(5), note: "Nothing found.", libraryLive: live };
    const stored = storeResearchCard(papers as never);
    expect(stored).not.toContain("libraryLive");
    expect(readResearchCard(stored)).toMatchObject({ libraryMatches: m(5), note: "Nothing found." });
    const noSources = storeResearchCard({ kind: "no-sources", suggestQuery: "q", libraryMatches: m(3), libraryLive: live } as never);
    expect(noSources).not.toContain("libraryLive");
    expect(readResearchCard(noSources)).toMatchObject({ libraryMatches: m(3) });
    expect(readResearchCard(storeResearchCard({ ...card(), libraryMatches: m(6) } as never))).toBeNull();
    expect(readResearchCard(storeResearchCard({ kind: "no-sources", suggestQuery: "q", libraryMatches: m(4) } as never))).toBeNull();
    expect(readResearchCard(storeResearchCard({ ...card(), note: "x".repeat(301) } as never))).toBeNull();
  });

  it("reads old cards without the new fields exactly as before", () => {
    const old = readResearchCard(storeResearchCard(card()));
    expect(old).toEqual(card());
    expect(old).not.toHaveProperty("libraryMatches");
    expect(old).not.toHaveProperty("note");
  });
});
