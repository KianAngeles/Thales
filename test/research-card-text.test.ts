import { describe, expect, it } from "vitest";
import {
  fitPaperText,
  omissionMarker,
  stripReferenceList,
} from "@/src/features/research/domain/card-text";
// The section functions are imported as a namespace so that, until they exist,
// each test that needs one fails on its own instead of the whole file failing
// to load.
import * as cardText from "@/src/features/research/domain/card-text";
import {
  estimatePromptTokens,
  promptCharBudget,
} from "@/src/lib/ai/token-budget";

// Fitting a paper into what a free provider accepts, honestly.
//
// The budget is a hard ceiling enforced by someone else's API: one character
// over is a refusal. And a card built from part of a paper has to say so —
// the whole reason `cardPartialRead` exists.

function paper(options: { bodyChars: number; references?: boolean }) {
  const sentence = "Teacher workload was associated with emotional exhaustion in the sample. ";
  const intro = "Abstract\nThis study examines teacher workload.\n\n1. Introduction\n";
  const conclusion = "\n\n6. Conclusion\nWorkload predicts burnout; limitations include a single region.";
  const middle = sentence.repeat(Math.ceil(options.bodyChars / sentence.length));
  const references = options.references
    ? "\n\nReferences\nReyes, A. (2019). Workload and burnout. Journal of Education, 12(3), 1-20.\n".repeat(1) +
      "Santos, B. (2021). Teachers at risk. Educational Review, 4, 44-60.\n".repeat(80)
    : "";

  return `${intro}${middle}${conclusion}${references}`;
}

describe("the reference list", () => {
  it("is dropped when it closes the paper", () => {
    const text = paper({ bodyChars: 20_000, references: true });
    const result = stripReferenceList(text);

    expect(result.removed).toBe(true);
    expect(result.text).not.toContain("Santos, B.");
    expect(result.text).toContain("6. Conclusion");
  });

  it("is recognised with a section number", () => {
    const text = `${"Body text. ".repeat(500)}\n\n7. References\nReyes, A. (2019).`;

    expect(stripReferenceList(text).removed).toBe(true);
  });

  it("is not confused with a mention in running prose", () => {
    const text = `${"Body text. ".repeat(500)}\nThe references cited above disagree.\n${"More. ".repeat(50)}`;

    expect(stripReferenceList(text).removed).toBe(false);
  });

  it("is not cut at an early heading, which would discard the paper", () => {
    // A table of contents or a running header near the start.
    const text = `Contents\nReferences\n${"Body text. ".repeat(2000)}`;

    expect(stripReferenceList(text)).toEqual({ text, removed: false });
  });
});

describe("fitting a paper to a budget", () => {
  it("leaves a paper that fits untouched, and not partial", () => {
    const text = paper({ bodyChars: 5_000 });
    const result = fitPaperText(text, 80_000);

    expect(result.text).toBe(text);
    expect(result.partialRead).toBe(false);
    expect(result.omittedChars).toBe(0);
  });

  it("does not call a read partial when only the references went", () => {
    // The bibliography holds no findings. Dropping it loses nothing a card
    // records, so it must not set the warning a student is told to act on.
    const text = paper({ bodyChars: 20_000, references: true });
    const body = stripReferenceList(text).text;
    const result = fitPaperText(text, body.length + 10);

    expect(result.referencesRemoved).toBe(true);
    expect(result.partialRead).toBe(false);
  });

  it("keeps the start and the end of a paper too long to send", () => {
    const text = paper({ bodyChars: 150_000 });
    const result = fitPaperText(text, 22_000);

    expect(result.partialRead).toBe(true);
    expect(result.text.startsWith("Abstract")).toBe(true);
    expect(result.text).toContain("1. Introduction");
    expect(result.text).toContain("6. Conclusion");
    expect(result.text).toContain("limitations include a single region");
  });

  it("marks where the middle was left out, and how much", () => {
    const text = paper({ bodyChars: 150_000 });
    const result = fitPaperText(text, 22_000);

    expect(result.text).toContain(omissionMarker(result.omittedChars).trim());
    expect(result.omittedChars).toBeGreaterThan(100_000);
    expect(result.text).toMatch(/characters from the middle of this paper were not included/);
  });

  it("never exceeds the budget, marker included", () => {
    for (const bodyChars of [30_000, 90_000, 400_000]) {
      for (const budget of [8_000, 22_600, 79_999]) {
        const result = fitPaperText(paper({ bodyChars, references: true }), budget);

        expect(result.text.length).toBeLessThanOrEqual(budget);
      }
    }
  });

  it("accounts for every character it did not send", () => {
    const text = paper({ bodyChars: 150_000 });
    const result = fitPaperText(text, 22_000);
    const marker = omissionMarker(result.omittedChars);
    const sentBody = result.text.length - marker.length;

    // Whitespace trimmed at the two cut points is the only slack.
    expect(Math.abs(sentBody + result.omittedChars - text.length)).toBeLessThan(10);
  });

  it("does not split a word at either cut", () => {
    const result = fitPaperText(paper({ bodyChars: 150_000 }), 22_000);
    const [head, tail] = result.text.split(/\n\n\[… [\d,]+ characters[^\]]*\]\n\n/);

    const words = new Set(
      "Teacher workload was associated with emotional exhaustion in the sample.".split(" "),
    );

    expect(words.has(head.split(/\s+/).at(-1)!)).toBe(true);
    expect(words.has(tail.split(/\s+/)[0])).toBe(true);
  });
});

// Reading a long paper by section.
//
// The fixtures copy the shape of real stored text (see src/lib/pdf/extraction.ts):
// `[Page N]` alone on a line sits just before the next heading, so it ends the
// previous section; nearly every heading is `###` whatever its depth.

const FILLER = "Participants reported lower exhaustion after the change ";

// One paragraph of about `chars` characters. It has no full stop inside, so a
// paragraph that ends in "." was not cut in the middle.
function para(label: string, chars = 300) {
  const text = `${label} ${FILLER.repeat(Math.ceil(chars / FILLER.length))}`;

  return `${text.slice(0, chars - 1).trimEnd()}.`;
}

function paras(label: string, count: number, chars: number) {
  return Array.from({ length: count }, (_, i) => para(`${label}-${i + 1}`, chars)).join(
    "\n\n",
  );
}

// A heading and its text, led by the page marker that precedes it in real text.
function part(heading: string, body: string, page?: number) {
  const marker = page === undefined ? "" : `[Page ${page}]\n\n`;

  return `${marker}### ${heading}\n\n${body}\n\n`;
}

const REFERENCE_LIST =
  "\n\n[Page 11]\n\nReferences\n" +
  "Santos, B. (2021). Teachers at risk. Educational Review, 4, 44-60.\n".repeat(80);

// About 40k characters. At a 20k budget what has to go is the literature review.
function longPaper() {
  return (
    [
      part("Abstract", paras("ABSTRACT", 1, 1500), 1),
      part("Introduction", paras("INTRO", 3, 1400), 2),
      part("Review of Related Literature", paras("LIT", 8, 2000), 3),
      part("Methods", paras("METHODS", 4, 700), 7),
      part("Results", paras("RESULTS", 6, 1500), 8),
      part("Discussion", paras("DISC", 3, 1700), 10),
    ].join("") + REFERENCE_LIST
  );
}

// Results alone are bigger than the whole budget.
function hugeResultsPaper() {
  return [
    part("Abstract", paras("ABSTRACT", 1, 1200), 1),
    part("Introduction", paras("INTRO", 2, 1400), 2),
    part("Methods", paras("METHODS", 2, 700), 3),
    part("Results", paras("RESULTS", 10, 3000), 4),
    part("Discussion", paras("DISC", 2, 1500), 9),
  ].join("");
}

function sectionKinds(body: string) {
  return cardText.splitPaperSections(body).map((section) => section.kind);
}

function sectionHeadings(body: string) {
  return cardText.splitPaperSections(body).map((section) => section.heading);
}

describe("classifying a heading", () => {
  it.each([
    ["Abstract", "abstract"],
    ["ABSTRACT", "abstract"],
    ["Results", "results"],
    ["## Results and Discussion", "results"],
    ["Analysis and Results", "results"],
    ["4. Findings", "results"],
    ["CHAPTER IV", "results"],
    ["Chapter 4", "results"],
    ["PRESENTATION, ANALYSIS AND INTERPRETATION OF DATA", "results"],
    ["Analysis and Interpretation of Data", "results"],
    ["Discussion", "discussion"],
    ["6. Conclusions", "discussion"],
    ["Implications", "discussion"],
    ["Conclusions and Recommendations", "discussion"],
    ["Summary, Conclusions and Recommendations", "discussion"],
    ["Limitations of the Study", "limitations"],
    ["Limitations", "limitations"],
    ["3.1 Methodology", "methods"],
    ["II. Materials and Methods", "methods"],
    ["Research Design", "methods"],
    ["Introduction", "introduction"],
    ["Background of the Study", "introduction"],
    ["Background and Related Literature", "introduction"],
    ["Review of Related Literature", "literature"],
    ["Related Work", "literature"],
    ["Theoretical Framework", "literature"],
    ["CHAPTER II", "other"],
    ["Table 2", "other"],
    ["HOLY ANGEL UNIVERSITY", "other"],
    // The word alone, inside a longer title, is not a results section.
    ["Effect of teaching methods", "other"],
    ["Results-oriented management", "other"],
  ])("puts %j in %s", (heading, kind) => {
    expect(cardText.classifyHeading(heading, false)).toBe(kind);
  });

  it("reads a Summary before the introduction as the abstract", () => {
    expect(cardText.classifyHeading("Summary", false)).toBe("abstract");
  });

  it("does not read a Summary after the introduction as the abstract", () => {
    expect(cardText.classifyHeading("Summary", true)).toBe("other");
  });

  it("reads Summary of Findings late in the paper as the discussion", () => {
    expect(cardText.classifyHeading("Summary of Findings", true)).toBe("discussion");
  });
});

describe("splitting a paper into sections", () => {
  it("covers the whole text, one section after another", () => {
    const body = [
      part("Abstract", para("A")),
      part("1. Introduction", para("I")),
      part("4. Results", para("R")),
    ].join("");
    const sections = cardText.splitPaperSections(body);

    expect(sections).toHaveLength(3);
    expect(sections[0].start).toBe(0);
    expect(sections[1].start).toBe(sections[0].end);
    expect(sections[2].start).toBe(sections[1].end);
    expect(sections[2].end).toBe(body.length);
    expect(sections.map((s) => s.kind)).toEqual(["abstract", "introduction", "results"]);
  });

  it("gives headings as printed, without the hashes", () => {
    expect(sectionHeadings(part("4. Results", para("R")))).toEqual(["4. Results"]);
  });

  it("keeps what comes before the first heading as a section of its own", () => {
    const sections = cardText.splitPaperSections(
      `Burnout in Teachers\n\n${part("Abstract", para("A"))}`,
    );

    expect(sections.map((s) => [s.heading, s.kind])).toEqual([
      ["", "other"],
      ["Abstract", "abstract"],
    ]);
    expect(sections[0].start).toBe(0);
  });

  it("finds numbered and CHAPTER lines that are not markdown headings", () => {
    const body =
      `1. Introduction\n\n${para("I")}\n\n4. Results\n\n${para("R")}\n\n` +
      // A survey item is a numbered line too, but not a section.
      `12. I feel tired at the end of the day\n\n${para("S")}\n\n` +
      `CHAPTER V\n\n${para("D")}`;

    expect(sectionHeadings(body)).toEqual(["1. Introduction", "4. Results", "CHAPTER V"]);
  });

  it("does not take a running header for a heading", () => {
    // The same header on every page, with a page number that changes.
    const header = (n: number) => `\n\n[Page ${n}]\n\n### HOLY ANGEL UNIVERSITY\n\n`;
    const body =
      part("Abstract", para("A")).trimEnd() +
      header(2) +
      para("B") +
      "\n\n" +
      part("Introduction", para("I")).trimEnd() +
      header(3) +
      para("C") +
      "\n\n" +
      part("Results", para("R")).trimEnd() +
      header(4) +
      para("D");
    const sections = cardText.splitPaperSections(body);

    expect(sections.map((s) => s.heading)).toEqual(["Abstract", "Introduction", "Results"]);
    expect(body.slice(sections[0].start, sections[0].end)).toContain("HOLY ANGEL UNIVERSITY");
  });

  it("keeps subheadings and a table caption inside the results", () => {
    const body = [
      part("Results", para("R1")),
      part("4.1 Descriptive statistics", para("R2")).replace("###", "####"),
      part("Table 2", para("R3")),
      part("Discussion", para("D")),
    ].join("");
    const sections = cardText.splitPaperSections(body);

    expect(sections.map((s) => s.kind)).toEqual(["results", "discussion"]);
    expect(body.slice(sections[0].start, sections[0].end)).toContain("Table 2");
  });

  it("starts a new section at back matter after the results", () => {
    const body = [
      part("Results", para("R")),
      part("Table 2", para("T")),
      part("Acknowledgments", para("K")),
    ].join("");

    expect(sectionKinds(body)).toEqual(["results", "other"]);
  });

  it("starts a new section at a numbered heading of the same depth", () => {
    const body = [part("4. Results", para("R")), part("5. Ethics", para("E"))].join("");

    expect(sectionHeadings(body)).toEqual(["4. Results", "5. Ethics"]);
    expect(sectionKinds(body)).toEqual(["results", "other"]);
  });

  it("starts a section for limitations placed under the discussion", () => {
    const body = [
      part("Discussion", para("D")),
      part("Limitations", para("L")).replace("###", "####"),
    ].join("");

    expect(sectionKinds(body)).toEqual(["discussion", "limitations"]);
  });

  it("keeps the sub-headings of a structured abstract in the abstract", () => {
    const body = [
      "### Abstract\n\n",
      part("Background", para("A1")).replace("###", "####"),
      part("Methods", para("A2")).replace("###", "####"),
      part("Results", para("A3")).replace("###", "####"),
      part("Conclusion", para("A4")).replace("###", "####"),
      part("Introduction", para("I")),
    ].join("");

    expect(sectionKinds(body)).toEqual(["abstract", "introduction"]);
  });

  it("reads Summary as the abstract only before the introduction", () => {
    const body = [
      part("Summary", para("S1")),
      part("Introduction", para("I")),
      part("Results", para("R")),
      part("Summary of Findings", para("S2")),
    ].join("");

    expect(sectionKinds(body)).toEqual([
      "abstract",
      "introduction",
      "results",
      "discussion",
    ]);
  });

  it("makes one section of a chapter line and the title that follows it", () => {
    const body = [
      "### Chapter 3\n\n### Methodology\n\n" + para("M") + "\n\n",
      // The title wraps onto a second line, as extracted text often does.
      "### Chapter 4\n\n### Presentation, Analysis and\nInterpretation of Data\n\n" +
        para("R") +
        "\n\n",
      "### Chapter 5\n\n### Summary, Conclusions and Recommendations\n\n" + para("D"),
    ].join("");
    const sections = cardText.splitPaperSections(body);

    expect(sections.map((s) => s.kind)).toEqual(["methods", "results", "discussion"]);
    expect(sections[0].heading).toBe("Chapter 3 Methodology");
    expect(sections[1].heading.startsWith("Chapter 4")).toBe(true);
  });

  it("calls CHAPTER IV with an unrecognised title the results", () => {
    const body = `### CHAPTER IV\n\n### What the Teachers Told Us\n\n${para("R")}`;
    const sections = cardText.splitPaperSections(body);

    expect(sections).toHaveLength(1);
    expect(sections[0].kind).toBe("results");
    expect(sections[0].heading).toBe("CHAPTER IV What the Teachers Told Us");
  });
});

describe("fitting a long paper by section", () => {
  it("keeps what holds findings and drops the literature review", () => {
    const result = fitPaperText(longPaper(), 20_000);

    expect(result.text.length).toBeLessThanOrEqual(20_000);
    expect(result.partialRead).toBe(true);
    expect(result.omittedChars).toBeGreaterThan(0);
    expect(result.text).toContain("ABSTRACT-1");
    expect(result.text).toContain("RESULTS-1");
    expect(result.text).toContain("RESULTS-6");
    expect(result.text).toContain("DISC-3");
    expect(result.text).toContain("INTRO-1");
    expect(result.text).not.toContain("INTRO-2");
    expect(result.text).not.toContain("LIT-1");
    expect(result.text).toContain("[Review of Related Literature not included]");
  });

  it("keeps only the first 1,500 characters of the methods", () => {
    const text = fitPaperText(longPaper(), 20_000).text;
    const methods = text.split("### Methods")[1].split("### Results")[0];
    const kept = methods.split("[… rest of Methods not included …]")[0];

    expect(text).toContain("METHODS-1");
    expect(text).not.toContain("METHODS-3");
    expect(kept.length).toBeLessThanOrEqual(1_500 + 10);
    expect(methods).toContain("[… rest of Methods not included …]");
    expect(text).toContain("[… rest of Introduction not included …]");
  });

  it("puts the kept sections back in paper order", () => {
    const text = fitPaperText(longPaper(), 20_000).text;
    const order = ["Abstract", "Introduction", "Methods", "Results", "Discussion"].map((h) =>
      text.indexOf(`### ${h}`),
    );

    expect(order.every((at) => at !== -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("starts every kept section with the page it is on", () => {
    const text = fitPaperText(longPaper(), 20_000).text;

    // Each marker sat at the end of the section before, which was cut or left out.
    expect(text).toMatch(/\[Page 1\]\s*\n+### Abstract/);
    expect(text).toMatch(/\[Page 2\]\s*\n+### Introduction/);
    expect(text).toMatch(/\[Page 7\]\s*\n+### Methods/);
    expect(text).toMatch(/\[Page 8\]\s*\n+### Results/);
    expect(text).toMatch(/\[Page 10\]\s*\n+### Discussion/);
  });

  it("does not repeat a page marker or leave one dangling", () => {
    const text = fitPaperText(longPaper(), 20_000).text;

    expect(text.match(/\[Page 10\]/g)).toHaveLength(1);
    // Page 11 only introduced the reference list that was dropped.
    expect(text).not.toContain("[Page 11]");
  });

  it("says which parts it read and which it skipped", () => {
    const result = fitPaperText(longPaper(), 20_000);

    expect(result.readParts).toEqual([
      "abstract",
      "introduction",
      "methods",
      "results",
      "discussion",
    ]);
    // Shortening the methods and the introduction is not skipping them.
    expect(result.skippedParts).toEqual(["literature"]);
  });

  it("cuts results bigger than the budget at a paragraph, and keeps the abstract", () => {
    const result = fitPaperText(hugeResultsPaper(), 20_000);
    const marker = "[… rest of Results not included …]";
    const before = result.text.split(marker)[0].trimEnd();

    expect(result.text.length).toBeLessThanOrEqual(20_000);
    expect(result.text).toContain("ABSTRACT-1");
    expect(result.text).toContain("RESULTS-1");
    expect(result.text).not.toContain("RESULTS-10");
    expect(result.text).toContain(marker);
    // Every paragraph ends in a full stop, and none has one inside.
    expect(before.endsWith(".")).toBe(true);
    expect(result.readParts).toContain("results");
    expect(result.skippedParts).toContain("results");
  });

  it("falls back to the start and the end when the paper has one heading", () => {
    const text = `### The Whole Paper\n\n${paras("BODY", 40, 1_000)}`;
    const result = fitPaperText(text, 20_000);

    expect(result).toEqual(cardText.fitPaperEnds(text, 20_000));
    expect(result.readParts).toBeNull();
    expect(result.skippedParts).toBeNull();
  });

  it("falls back when there is no results or discussion section", () => {
    const text = [
      part("Abstract", paras("ABSTRACT", 1, 1_000)),
      part("Introduction", paras("INTRO", 6, 1_500)),
      part("Methods", paras("METHODS", 6, 1_500)),
      part("Review of Related Literature", paras("LIT", 12, 2_000)),
    ].join("");
    const result = fitPaperText(text, 20_000);

    expect(result).toEqual(cardText.fitPaperEnds(text, 20_000));
    expect(result.readParts).toBeNull();
  });

  it("is not switched to section reading by a table of contents", () => {
    // Headings with nothing under them are a list of contents, not sections.
    const contents = ["Abstract", "Introduction", "Results", "Discussion", "Appendices"]
      .map((heading) => `### ${heading}`)
      .join("\n");
    const text = `${contents}\n\n${paras("BODY", 40, 1_000)}`;
    const result = fitPaperText(text, 20_000);

    expect(result).toEqual(cardText.fitPaperEnds(text, 20_000));
    expect(result.readParts).toBeNull();
  });

  it("reads a thesis whose results chapter is headed CHAPTER IV", () => {
    const text = [
      part("Introduction", paras("INTRO", 4, 1_500)),
      part("Review of Related Literature", paras("LIT", 12, 2_000)),
      part("Methodology", paras("METHODS", 2, 700)),
      "### CHAPTER IV\n\n### PRESENTATION, ANALYSIS AND INTERPRETATION OF DATA\n\n" +
        paras("RESULTS", 8, 1_500) +
        "\n\n",
      "### CHAPTER V\n\n### Summary, Conclusions and Recommendations\n\n" +
        paras("DISC", 2, 1_500),
    ].join("");
    const result = fitPaperText(text, 20_000);

    expect(result.text).toContain("RESULTS-8");
    expect(result.text).toContain("DISC-2");
    expect(result.text).not.toContain("LIT-1");
    expect(result.text.length).toBeLessThanOrEqual(20_000);
  });

  it("leaves a sectioned paper that fits exactly as it is", () => {
    const text = [
      part("Abstract", para("A")),
      part("Results", para("R")),
      part("Discussion", para("D")),
    ].join("");

    expect(fitPaperText(text, 80_000).text).toBe(text);
  });

  it("calls a whole paper neither read nor skipped by part", () => {
    const text = [part("Abstract", para("A")), part("Results", para("R"))].join("");
    const result = fitPaperText(text, 80_000);

    expect(result.partialRead).toBe(false);
    expect(result.readParts).toBeNull();
    expect(result.skippedParts).toBeNull();
  });

  it("never exceeds the budget, even with two hundred headings", () => {
    const kinds = [
      "Results",
      "Discussion",
      "Methods",
      "Review of Literature",
      "Limitations",
      "Findings",
    ];
    const thesis = Array.from({ length: 200 }, (_, i) =>
      part(`${i + 1}. ${kinds[i % kinds.length]}`, para(`T${i}`, 700), i + 1),
    ).join("");

    for (const budget of [8_000, 20_000, 79_999]) {
      expect(fitPaperText(thesis, budget).text.length).toBeLessThanOrEqual(budget);
    }
  });

  it("never exceeds the budget on a sectioned paper at any budget", () => {
    for (const budget of [8_000, 20_000, 79_999]) {
      expect(fitPaperText(longPaper(), budget).text.length).toBeLessThanOrEqual(budget);
      expect(fitPaperText(hugeResultsPaper(), budget).text.length).toBeLessThanOrEqual(budget);
    }
  });
});

describe("fitting by section, more edges", () => {
  it("uses the start-and-end cut when sections would fill less than half the budget", () => {
    // Only the introduction and the conclusion are recognised; reading just
    // those would hold far less of the paper than the start-and-end cut does.
    const text =
      `### Introduction\n\n${paras("INTRO", 2, 1_000)}\n\n` +
      `${paras("BLOCK", 60, 1_000)}\n\n### Conclusion\n\n${paras("CONC", 1, 800)}`;
    const result = fitPaperText(text, 20_000);

    expect(result).toEqual(cardText.fitPaperEnds(text, 20_000));
    expect(result.readParts).toBeNull();
  });

  it("prints a numbered heading as it appears in the rest marker", () => {
    const text = [
      part("1. Abstract", paras("ABSTRACT", 1, 1_000), 1),
      part("4. Results", paras("RESULTS", 10, 3_000), 4),
      part("5. Discussion", paras("DISC", 2, 1_500), 9),
    ].join("");
    const result = fitPaperText(text, 20_000);

    expect(result.text).toContain("[… rest of 4. Results not included …]");
  });

  it("makes one results section of a chapter title split over separate heading lines", () => {
    const body =
      "### CHAPTER IV\n\n### PRESENTATION, ANALYSIS AND\n\n### INTERPRETATION OF DATA\n\n" +
      para("R");
    const sections = cardText.splitPaperSections(body);

    expect(sections).toHaveLength(1);
    expect(sections[0].kind).toBe("results");
  });

  it("joins a chapter line and its title across a page marker and a running header", () => {
    const header = (n: number) => `[Page ${n}]\n\n### HOLY ANGEL UNIVERSITY\n\n`;
    const body =
      part("Introduction", para("I")) +
      header(5) +
      "### CHAPTER IV\n\n" +
      header(6) +
      "### What the Teachers Told Us\n\n" +
      para("R") +
      "\n\n" +
      header(7) +
      part("Discussion", para("D"));
    const sections = cardText.splitPaperSections(body);

    expect(sections.map((s) => s.kind)).toEqual(["introduction", "results", "discussion"]);
    expect(sections[1].heading.startsWith("CHAPTER IV")).toBe(true);
  });

  it("reads a thesis of two hundred unrecognised headings plus results and discussion", () => {
    const filler = Array.from({ length: 200 }, (_, i) =>
      part(`Topic ${String.fromCharCode(65 + (i % 26))}${"x".repeat(i % 7)} number ${i}`, para(`T${i}`, 600), i + 1),
    ).join("");
    const text =
      part("Abstract", paras("ABSTRACT", 1, 1_000), 1) +
      filler +
      part("Results", paras("RESULTS", 8, 1_500), 300) +
      part("Discussion", paras("DISC", 3, 1_500), 310);

    for (const budget of [8_000, 20_000, 79_999]) {
      const result = fitPaperText(text, budget);

      expect(result.text.length).toBeLessThanOrEqual(budget);
      expect(result.readParts).not.toBeNull();
      expect(result.text).toContain("RESULTS-1");
    }
  });

  it("caps an introduction's first paragraph at 1,500 characters", () => {
    const text = [
      part("Abstract", paras("ABSTRACT", 1, 1_000), 1),
      part("Introduction", para("INTRO-1", 10_000), 2),
      part("Results", paras("RESULTS", 4, 1_500), 3),
      part("Discussion", paras("DISC", 2, 1_500), 4),
      part("Appendix A", paras("APP", 12, 2_000), 5),
    ].join("");
    const result = fitPaperText(text, 20_000);
    const intro = result.text.split("### Introduction")[1].split("### Results")[0];
    const kept = intro.split("[… rest of Introduction not included …]")[0];

    expect(result.text.length).toBeLessThanOrEqual(20_000);
    expect(kept.length).toBeLessThanOrEqual(1_500 + 10);
    expect(intro).toContain("[… rest of Introduction not included …]");
  });
});

describe("the start-and-end cut, which document chat still uses", () => {
  it("still cuts a sectioned paper to its start and its end", () => {
    const text = longPaper();
    const result = cardText.fitPaperEnds(text, 20_000);

    expect(result.partialRead).toBe(true);
    expect(result.text).toContain(omissionMarker(result.omittedChars).trim());
    expect(result.text.startsWith("[Page 1]")).toBe(true);
    expect(result.text).toContain("LIT-1");
    expect(result.text).not.toContain("[Review of Related Literature not included]");
    expect(result.readParts).toBeNull();
    expect(result.skippedParts).toBeNull();
  });

  it("gives what the card path used to give, for a paper with no sections", () => {
    const text = paras("BODY", 150, 1_000);

    expect(cardText.fitPaperEnds(text, 22_000)).toEqual({
      ...fitPaperText(text, 22_000),
      readParts: null,
      skippedParts: null,
    });
  });
});

describe("the token budget", () => {
  it("estimates high, so a budgeted prompt comes in under the real limit", () => {
    // Measured on Groq: 26,373 characters of card pack came to 6,657 tokens.
    expect(estimatePromptTokens(26_373)).toBeGreaterThan(6_657);
  });

  it("puts a Groq free-tier prompt comfortably under 8,000 real tokens", () => {
    const chars = promptCharBudget(8_000);

    // At the slowest tokenizer measured (3.57 chars/token), still under.
    expect(chars / 3.57).toBeLessThan(8_000);
    expect(chars).toBeGreaterThan(20_000);
  });
});
