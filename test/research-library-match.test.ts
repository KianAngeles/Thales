import { describe, expect, it } from "vitest";
import { looksLikePaper, matchLibrary, type LibraryCandidate } from "@/src/features/research/domain/library-match";

const paperOpening = "Sleep quality and academic performance\nAbstract\nWe study students.\nJournal of Sleep Research, Vol. 12";
const slides = "Week 3 · Sleep and memory\nSleep quality and academic performance in students\nThis abstract idea matters.";

function candidate(id: string, title: string, opening: string, day = 1): LibraryCandidate {
  return { id, title, opening, createdAt: new Date(2026, 0, day) };
}

describe("looksLikePaper", () => {
  it("accepts an abstract plus a journal pattern", () => {
    expect(looksLikePaper(paperOpening)).toBe(true);
  });
  it("accepts a single DOI", () => {
    expect(looksLikePaper("Some title\ndoi:10.1234/abc")).toBe(true);
  });
  it("rejects slides with one mid-sentence abstract", () => {
    expect(looksLikePaper(slides)).toBe(false);
  });
  it("rejects two different DOIs on a references slide", () => {
    expect(looksLikePaper("Lecture\ndoi:10.1234/abc\ndoi:10.5678/def")).toBe(false);
  });
  it("does not let a references slide supply two signals", () => {
    const text = "Lecture 4\nSleep and memory\nReferences\nWalker, M. (2009). Journal of Sleep Research, 18(1), pp. 1–10.";
    expect(looksLikePaper(text)).toBe(false);
  });
  it("accepts keywords plus references", () => {
    expect(looksLikePaper("Title\nKeywords: sleep, memory\nBody\nReferences\nA")).toBe(true);
  });
});

describe("matchLibrary", () => {
  const query = "sleep and academic performance";
  it("includes a paper matching all words", () => {
    const result = matchLibrary(query, [candidate("a", "Sleep quality and academic performance in college students", paperOpening)], 5);
    expect(result).toEqual([{ documentId: "a", title: "Sleep quality and academic performance in college students", score: result[0].score }]);
    expect(result[0].score).toBeGreaterThan(0);
  });
  it("excludes a paper matching 1 of 3 words", () => {
    const opening = "Academic integrity\nAbstract\nText\nJournal of Ethics, Vol. 2";
    expect(matchLibrary(query, [candidate("a", "Academic integrity", opening)], 5)).toEqual([]);
  });
  it("excludes slides matching all words", () => {
    expect(matchLibrary(query, [candidate("s", "Sleep and academic performance", slides)], 5)).toEqual([]);
  });
  it("matches whole words only", () => {
    const opening = "Sleepless academics performances\nAbstract\nJournal of X, Vol. 1";
    expect(matchLibrary(query, [candidate("a", "Sleepless academics", opening)], 5)).toEqual([]);
  });
  it("scores title words double and counts a word once", () => {
    const opening = "Intro\nAbstract\nperformance performance\nJournal of X, Vol. 1";
    const [hit] = matchLibrary(query, [candidate("a", "Sleep and academic", opening)], 5);
    expect(hit.score).toBe(2 * 2 + 1);
  });
  it("caps at the limit, best first", () => {
    const list = [1, 2, 3, 4, 5].map((n) =>
      candidate(`d${n}`, n === 4 ? "Sleep academic performance" : "Sleep academic", paperOpening + (n === 4 ? "" : " performance"), n));
    const result = matchLibrary(query, list, 3);
    expect(result).toHaveLength(3);
    expect(result[0].documentId).toBe("d4");
  });
  it("breaks ties by newest", () => {
    const a = candidate("old", "Sleep academic performance", paperOpening, 1);
    const b = candidate("new", "Sleep academic performance", paperOpening, 9);
    expect(matchLibrary(query, [a, b], 5).map((r) => r.documentId)).toEqual(["new", "old"]);
  });
  it("returns nothing for a query with fewer than 2 topic words", () => {
    expect(matchLibrary("sleep", [candidate("a", "Sleep", paperOpening)], 5)).toEqual([]);
  });
});
