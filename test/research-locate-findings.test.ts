import { describe, expect, it } from "vitest";
import {
  locateFindings,
  normaliseForMatch,
} from "@/src/features/research/domain/locate-findings";

// The locator is how a finding's quote becomes a page. The rule it is built
// around: no location is better than a wrong one, so every doubt is a miss.

const QUOTE = "teachers reported significantly higher exhaustion under heavy workload";

function pdfText(pages: Record<number, string>): string {
  return Object.entries(pages)
    .map(([n, body]) => `[Page ${n}]\n\n${body}`)
    .join("\n\n");
}

// A page long enough to have a body between its header and footer lines:
// pages of four lines or fewer never give a printed page.
function page(...lines: string[]): string {
  return ["Journal of Teacher Studies", "Volume 12, Issue 3", ...lines, "Further discussion follows."].join("\n");
}

function find(text: string, quote: string, pageRef = "") {
  return locateFindings(text, [{ id: "f1", quote, pageRef }]);
}

describe("locating on a PDF with page markers", () => {
  it("finds the page a quote is on", () => {
    const text = pdfText({
      3: "Intro text that says nothing relevant at all here.",
      4: `Results. ${QUOTE}. More text.`,
    });

    expect(find(text, QUOTE).located.f1).toEqual({
      quote: QUOTE,
      pdfPage: 4,
      section: null,
      printedPage: null,
    });
  });

  it("finds a quote that a line-break hyphen split", () => {
    const text = pdfText({
      2: "Filler.\n\nteachers reported sig-\nnificantly higher exhaustion under heavy workload today",
    });

    expect(find(text, QUOTE).located.f1?.pdfPage).toBe(2);
  });

  it("reports the start page when a quote spans a page break", () => {
    const text = pdfText({
      5: "Filler. teachers reported significantly higher",
      6: "exhaustion under heavy workload in the sample.",
    });

    expect(find(text, QUOTE).located.f1?.pdfPage).toBe(5);
  });

  it("takes the first occurrence when a quote is in two places", () => {
    const text = pdfText({ 1: `A ${QUOTE}.`, 7: `B ${QUOTE}.` });

    expect(find(text, QUOTE).located.f1?.pdfPage).toBe(1);
  });

  it("leaves a quote that is not in the text out of the result", () => {
    const text = pdfText({ 1: "Nothing of the kind appears in this paper." });

    expect(find(text, QUOTE).located).toEqual({});
  });

  it("skips a quote under six words", () => {
    const text = pdfText({ 1: "workload predicted exhaustion strongly" });

    expect(find(text, "workload predicted exhaustion strongly").located).toEqual(
      {},
    );
  });

  it("skips a quote over sixty words", () => {
    const long = Array.from({ length: 61 }, (_, i) => `word${i}`).join(" ");

    expect(find(pdfText({ 1: long }), long).located).toEqual({});
  });

  it("reports the highest page marker as the page count", () => {
    const text = pdfText({ 1: "a", 2: "b", 12: "c" });

    expect(find(text, QUOTE).pageCount).toBe(12);
  });

  it("matches across curly quotes and ligatures", () => {
    const text = pdfText({
      9: "The \u201Cworkload effect\u201D was \ufb01rst seen among teachers in older cohorts.",
    });
    const quote = 'The "workload effect" was first seen among teachers';

    expect(find(text, quote).located.f1?.pdfPage).toBe(9);
  });
});

describe("printed page numbers", () => {
  it("confirms a printed page only when it stands alone on that page", () => {
    const text = pdfText({ 4: page(`${QUOTE}.`, "Results follow.", "345") });

    expect(find(text, QUOTE, "p. 345").located.f1?.printedPage).toBe("345");
  });

  it("gives null when the number is not a standalone line", () => {
    const text = pdfText({ 4: page(`${QUOTE}. See table 345 for more.`, "Results follow.") });

    expect(find(text, QUOTE, "p. 345").located.f1?.printedPage).toBeNull();
  });

  it("ignores a section reference even when its digit stands alone", () => {
    const text = pdfText({ 4: page(`${QUOTE}.`, "Results follow.", "3") });

    expect(find(text, QUOTE, "§3.2").located.f1?.printedPage).toBeNull();
    expect(find(text, QUOTE, "3.2").located.f1?.printedPage).toBeNull();
  });

  it("takes the first number of a page range, and a bare number", () => {
    const text = pdfText({ 4: page(`${QUOTE}.`, "Results follow.", "345") });

    expect(find(text, QUOTE, "pp. 345-350").located.f1?.printedPage).toBe("345");
    expect(find(text, QUOTE, "345").located.f1?.printedPage).toBe("345");
  });

  it("gives null when the number is on a different page", () => {
    const text = pdfText({ 4: page(`${QUOTE}.`, "Results follow."), 5: page("Results follow.", "More results.", "345") });

    expect(find(text, QUOTE, "p. 345").located.f1?.printedPage).toBeNull();
  });

  // A chart's axis ticks and a table's single-value rows are standalone
  // numbers too. Only a running header or footer is a page number.
  it("gives null when the number is only an axis label mid-page", () => {
    const text = pdfText({
      4: [
        "Journal of Teacher Studies",
        "Volume 12, Issue 3",
        "Figure 2. Exhaustion by workload band.",
        "0",
        "2",
        "4",
        "6",
        `${QUOTE}.`,
        "Further discussion follows in the next section.",
        "Results are summarised in the closing part.",
      ].join("\n"),
    });

    expect(find(text, QUOTE, "p. 4").located.f1?.printedPage).toBeNull();
  });

  it("confirms a number in the running header", () => {
    const text = pdfText({
      4: [
        "345",
        "Journal of Teacher Studies",
        "Figure 2 shows the bands.",
        `${QUOTE}.`,
        "Further discussion follows in the next section.",
        "Results are summarised in the closing part.",
      ].join("\n"),
    });

    expect(find(text, QUOTE, "p. 345").located.f1?.printedPage).toBe("345");
  });

  it("confirms a number in the running footer", () => {
    const text = pdfText({
      4: [
        "Journal of Teacher Studies",
        "Figure 2 shows the bands.",
        `${QUOTE}.`,
        "Further discussion follows in the next section.",
        "345",
        "Downloaded from journal.example.org",
      ].join("\n"),
    });

    expect(find(text, QUOTE, "p. 345").located.f1?.printedPage).toBe("345");
  });

  it("gives null when the footer number also stands alone mid-page", () => {
    const text = pdfText({
      4: [
        "Journal of Teacher Studies",
        "Figure 2 shows the bands.",
        "4",
        `${QUOTE}.`,
        "Further discussion follows in the next section.",
        "4",
      ].join("\n"),
    });

    expect(find(text, QUOTE, "p. 4").located.f1?.printedPage).toBeNull();
  });

  // On a page this short every line is a header or footer line, so the check
  // would accept any lone number, such as a figure page's last axis tick.
  it("gives null on a 3-line figure page with a lone number", () => {
    const text = pdfText({
      4: ["Figure 3. Exhaustion by workload band.", `${QUOTE}.`, "4"].join("\n"),
    });

    const located = find(text, QUOTE, "p. 4").located.f1;
    expect(located?.pdfPage).toBe(4);
    expect(located?.printedPage).toBeNull();
  });

  it("gives null on a page of exactly four text lines", () => {
    const text = pdfText({
      4: ["Journal of Teacher Studies", "Figure 3 shows the bands.", `${QUOTE}.`, "345"].join("\n"),
    });

    expect(find(text, QUOTE, "p. 345").located.f1?.printedPage).toBeNull();
  });

  it("still confirms a footer number on a five-line page", () => {
    const text = pdfText({
      4: [
        "Journal of Teacher Studies",
        "Figure 3 shows the bands.",
        `${QUOTE}.`,
        "Further discussion follows in the next section.",
        "345",
      ].join("\n"),
    });

    expect(find(text, QUOTE, "p. 345").located.f1?.printedPage).toBe("345");
  });
});

describe("locating on text with no page markers", () => {
  const text = [
    "## 1. Introduction",
    "Some words here.",
    "## 2.1 Results",
    `Overall, ${QUOTE} in the sample.`,
    "## 3 Discussion",
    "Closing words.",
  ].join("\n\n");

  it("gives the section instead of a page", () => {
    const result = find(text, QUOTE);

    expect(result.pageCount).toBeNull();
    expect(result.located.f1).toEqual({
      quote: QUOTE,
      pdfPage: null,
      section: "2.1 Results",
      printedPage: null,
    });
  });
});

describe("normaliseForMatch", () => {
  it("collapses whitespace, joins hyphenation and straightens quotes", () => {
    expect(normaliseForMatch("sig-\nnificant\n\n  \u201Cx\u201D  \u2019s")).toBe(
      'significant "x" \'s',
    );
  });
});
