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
import * as readPartsModule from "@/src/features/research/domain/read-parts";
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

  it.each(["References:", "References \t ", "REFERENCES : ", "  7.  Works Cited"])("is recognised as %j", (heading) => {
    const text = `${"Body text. ".repeat(500)}\n\n${heading}\nReyes, A. (2019).`;

    expect(stripReferenceList(text)).toEqual({ text: "Body text. ".repeat(500).trimEnd(), removed: true });
  });

  it("is looked for in linear time, whatever a file puts after the word", () => {
    // One line of the word, a run of spaces and a letter took over 40 seconds:
    // every space was tried as the place the colon might go.
    const text = `${"Body text. ".repeat(100)}\nreferences${" ".repeat(398_000)}x`;
    const started = performance.now();
    const result = stripReferenceList(text);

    expect(performance.now() - started).toBeLessThan(100);
    expect(result).toEqual({ text, removed: false });
  }, 10_000);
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
function longPaper(
  options: { intro?: string; literatureHeading?: string; literature?: string; discussion?: string } = {},
) {
  return (
    [
      part("Abstract", paras("ABSTRACT", 1, 1500), 1),
      options.intro ?? part("Introduction", paras("INTRO", 3, 1400), 2),
      part(options.literatureHeading ?? "Review of Related Literature", options.literature ?? paras("LIT", 8, 2000), 3),
      part("Methods", paras("METHODS", 4, 700), 7),
      part("Results", paras("RESULTS", 6, 1500), 8),
      part("Discussion", options.discussion ?? paras("DISC", 3, 1700), 10),
    ].join("") + REFERENCE_LIST
  );
}

// The same 40k characters, with a discussion that would fill a 20k budget by itself.
function longDiscussionPaper() {
  return longPaper({ literature: paras("LIT", 3, 2000), discussion: paras("DISC", 9, 1700) });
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
    ["CHAPTER V SUMMARY, CONCLUSIONS, AND RECOMMENDATIONS", "discussion"],
    ["Discussion of Findings", "discussion"],
    ["5. Discussion of Results", "discussion"],
    ["Data Analysis", "results"],
    ["4. DATA ANALYSIS", "results"],
    ["Analysis of Data", "results"],
    ["Data Analysis and Interpretation", "results"],
    ["CHAPTER IV: DATA ANALYSIS", "results"],
    // Chapter four of a thesis, however it words it.
    ["CHAPTER 4: PRESENTATION, ANALYSIS AND DISCUSSION OF FINDINGS", "results"],
    ["CHAPTER IV PRESENTATION AND DISCUSSION OF RESULTS", "results"],
    ["CHAPTER 4 DATA ANALYSIS AND DISCUSSION OF FINDINGS", "results"],
    ["Presentation and Discussion of the Results", "results"],
    ["Results, Analysis and Discussion of Findings", "results"],
    ["Findings: Discussion of Results", "results"],
    ["CHAPTER IV: DISCUSSION OF FINDINGS", "results"],
    ["CHAPTER 4 DISCUSSION OF THE RESULTS", "results"],
    ["CHAPTER 4 RESULTS PRESENTATION AND DISCUSSION OF FINDINGS", "results"],
    ["CHAPTER V: DISCUSSION OF FINDINGS", "discussion"],
    ["Summary and Discussion of Findings", "discussion"],
    ["Research Methodology", "methods"],
    ["CHAPTER III RESEARCH METHODOLOGY", "methods"],
    ["Methodology of the Study", "methods"],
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
    // How the data were gathered, not what they showed.
    ["Data Collection and Data Analysis", "other"],
    ["2.4 Data Analysis Plan", "other"],
    ["Data Analysis and Statistical Software", "other"],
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
      part("Methods", para("M")),
      part("Results", para("R")),
      part("Discussion", para("D")),
    ].join("");

    // The abstract's own headings are told from the paper's by the same kinds
    // coming again later.
    expect(sectionKinds(body)).toEqual([
      "abstract",
      "introduction",
      "methods",
      "results",
      "discussion",
    ]);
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

  it("keeps only the first 1,500 characters of the methods when nothing more fits", () => {
    const text = fitPaperText(longPaper(), 17_800).text;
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
    const result = fitPaperText(longPaper(), 20_500);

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

describe("fix round 1: layouts that lost the results", () => {
  const P = (label: string) => para(label);

  it("keeps numbered children inside an unnumbered Findings section", () => {
    const body = [
      part("Findings", P("F")),
      part("1. Heavy workload", P("A")),
      part("2. Lost sleep", P("B")),
      part("Discussion", P("D")),
    ].join("");

    expect(sectionKinds(body)).toEqual(["results", "discussion"]);
  });

  it("keeps 4.1 and 4.2 inside Chapter 4 Results", () => {
    const body = [
      "### Chapter 4\n\n### Results\n\n" + P("R") + "\n\n",
      part("4.1 Teacher load", P("A")),
      part("4.2 Sleep", P("B")),
      "### Chapter 5\n\n### Discussion\n\n" + P("D"),
    ].join("");

    expect(sectionKinds(body)).toEqual(["results", "discussion"]);
  });

  it("keeps restarted numbering inside CHAPTER IV with an odd title", () => {
    const body =
      "### CHAPTER IV\n\n### What the Teachers Told Us\n\n" +
      P("R") +
      "\n\n" +
      part("1. Profile of the Respondents", P("A")) +
      part("2. Workload", P("B"));

    expect(sectionKinds(body)).toEqual(["results"]);
  });

  it("keeps IEEE lettered subsections in the results, and splits at the next roman section", () => {
    const body = [
      part("IV. RESULTS", P("R")),
      part("A. Setup", P("A")),
      part("B. Scores", P("B")),
      part("C. Notes", P("C")),
      part("D. More", P("D")),
      part("V. Ethics", P("E")),
      part("VI. DISCUSSION", P("X")),
    ].join("");

    expect(sectionKinds(body)).toEqual(["results", "other", "discussion"]);
    expect(sectionHeadings(body)[1]).toBe("V. Ethics");
  });

  it.each([
    [["### CHAPTER III", "### Methodology", "### Research Design"], "methods", "CHAPTER III Methodology"],
    [["### CHAPTER V", "### Conclusions", "### Overview"], "discussion", "CHAPTER V Conclusions"],
    [["### Chapter 5", "### Results", "### Demographics"], "results", "Chapter 5 Results"],
    [["### CHAPTER I", "### Introduction", "### Background of the Study"], "introduction", "CHAPTER I Introduction"],
  ])("stops joining a chapter title once it is recognised: %j", (lines, kind, heading) => {
    const sections = cardText.splitPaperSections(`${lines.join("\n\n")}\n\n${P("X")}`);

    expect(sections[0].kind).toBe(kind);
    expect(sections[0].heading).toBe(heading);
  });

  it.each([
    ["### Chapter 4 Results", "results"],
    ["### Chapter 4. Results", "results"],
    ["### CHAPTER 3 METHODOLOGY", "methods"],
    ["### Chapter 5: Discussion", "discussion"],
    ["### CHAPTER IV - RESULTS", "results"],
    ["Chapter 4 Results", "results"],
    ["CHAPTER 3 METHODOLOGY", "methods"],
    ["### Chapter 4 What We Found", "results"],
  ])("reads the one-line chapter heading %j", (line, kind) => {
    const sections = cardText.splitPaperSections(`${line}\n\n${P("X")}`);

    expect(sections).toHaveLength(1);
    expect(sections[0].kind).toBe(kind);
    expect(sections[0].heading).toBe(line.replace(/^### /, ""));
  });

  it("does not take a prose line that starts with Chapter 4 for a heading", () => {
    const body = [
      part("Introduction", "Chapter 4 presents the results of the survey.\n\n" + P("I")),
      part("Results", P("R")),
    ].join("");

    expect(sectionHeadings(body)).toEqual(["Introduction", "Results"]);
  });

  it("does not let a structured abstract swallow numbered sections", () => {
    const body = [
      part("Abstract", P("A")).replace("###", "##"),
      part("1. Introduction", P("I")),
      part("3. Results", P("R")),
      part("Discussion", P("D")).replace("###", "##"),
    ].join("");

    expect(sectionKinds(body)).toEqual(["abstract", "introduction", "results", "discussion"]);
  });

  it("does not let an abstract swallow unnumbered sections that occur once", () => {
    const body = [
      part("Abstract", P("A")).replace("###", "##"),
      part("Introduction", P("I")),
      part("Results", P("R")),
      part("Discussion", P("D")).replace("###", "##"),
    ].join("");

    expect(sectionKinds(body)).toEqual(["abstract", "introduction", "results", "discussion"]);
  });

  it("does not let a plain 1. Abstract line absorb the headings after it", () => {
    const body = `1. Abstract\n\n${P("A")}\n\n${part("Introduction", P("I"))}${part("Results", P("R"))}`;

    expect(sectionKinds(body)).toEqual(["abstract", "introduction", "results"]);
  });

  it("keeps a structured abstract's headings when the same kinds come again later", () => {
    const body = [
      "### Abstract\n\n",
      part("Background", P("A1")).replace("###", "####"),
      part("Results", P("A3")).replace("###", "####"),
      part("Introduction", P("I")),
      part("Results", P("R")),
    ].join("");

    expect(sectionKinds(body)).toEqual(["abstract", "introduction", "results"]);
  });

  it("does not report a short title page as sections skipped", () => {
    const text =
      part("Burnout in Public School Teachers", "Santos, A. and Reyes, B.") +
      part("Abstract", para("ABSTRACT", 300)) +
      part("Results", para("RESULTS-1", 30_000)) +
      part("Discussion", para("DISC", 500));
    const result = fitPaperText(text, 10_000);

    expect(result.text).not.toContain("Santos, A.");
    expect(result.readParts).not.toContain("other");
    expect(result.skippedParts).not.toContain("other");
  });

  it("reports a long title page that was left out as skipped", () => {
    const text =
      part("Burnout in Public School Teachers", para("FRONT", 700)) +
      part("Abstract", para("ABSTRACT", 300)) +
      part("Results", para("RESULTS-1", 30_000)) +
      part("Discussion", para("DISC", 500));
    const result = fitPaperText(text, 10_000);

    expect(result.text).not.toContain("FRONT");
    expect(result.skippedParts).toContain("other");
  });

  it("never lists the title page as read", () => {
    const text = part("A Study of Sleep", "Authors line.") + longPaper();
    const result = fitPaperText(text, 20_500);

    expect(result.text).toContain("Authors line.");
    expect(result.readParts).not.toContain("other");
  });

  it("keeps a methods section whose first line is a table header", () => {
    const body = [
      part("Abstract", P("A")),
      "### 3. Methods\n\n### Design Participants Exposure Attention measure\n\n" + P("M") + "\n\n",
      part("4. Results", P("R")),
      part("5. Discussion", P("D")),
    ].join("");

    expect(sectionKinds(body)).toEqual(["abstract", "methods", "results", "discussion"]);
  });

  it("keeps an unnumbered methods section whose first line is a table header", () => {
    const body = [
      part("Abstract", P("A")),
      "### Methods\n\n### Design Participants Exposure\n\n" + P("M") + "\n\n",
      part("Results", P("R")),
    ].join("");

    expect(sectionKinds(body)).toEqual(["abstract", "methods", "results"]);
  });

  it("still splits at back matter straight after a heading", () => {
    const body = [part("3. Methods", ""), part("Funding", P("F")), part("Results", P("R"))].join("");

    expect(sectionHeadings(body)).toContain("Funding");
  });

  it("counts a cut other section as skipped, and as read", () => {
    const text = [
      part("Abstract", paras("ABSTRACT", 1, 1_000)),
      part("Results", paras("RESULTS", 4, 1_500)),
      part("Discussion", paras("DISC", 2, 1_500)),
      part("Appendix A", paras("APP", 6, 2_000)),
    ].join("");
    const result = fitPaperText(text, 20_000);

    expect(result.text).toContain("APP-1");
    expect(result.text).toContain("[… rest of Appendix A not included …]");
    expect(result.readParts).toContain("other");
    expect(result.skippedParts).toContain("other");
  });

  it("counts a cut literature review as skipped, and as read", () => {
    const text = [
      part("Abstract", paras("ABSTRACT", 1, 1_000)),
      part("Review of Related Literature", paras("LIT", 8, 2_000)),
      part("Results", paras("RESULTS", 4, 1_500)),
      part("Discussion", paras("DISC", 2, 1_500)),
    ].join("");
    const result = fitPaperText(text, 20_000);

    expect(result.text).toContain("LIT-1");
    expect(result.text).not.toContain("LIT-8");
    expect(result.readParts).toContain("literature");
    expect(result.skippedParts).toContain("literature");
  });

  it("keeps a page break between the introduction heading and its paragraph", () => {
    const intro = "[Page 2]\n\n### Introduction\n\n[Page 3]\n\n" + paras("INTRO", 3, 1_400) + "\n\n";
    const text = fitPaperText(longPaper({ intro }), 20_000).text;

    expect(text).toMatch(/### Introduction\n\n\[Page 3\]\n\nINTRO-1/);
  });

  it("does not leave a page marker dangling before a rest marker", () => {
    const results =
      para("RESULTS-1", 1_000) + "\n\n" + para("RESULTS-2", 1_000) + "\n\n[Page 5]\n\n" + para("RESULTS-3", 3_000);
    const text = part("Results", results) + part("Discussion", para("DISC", 500));
    let sawRest = false;

    for (let budget = 3_000; budget <= 5_000; budget += 100) {
      const out = fitPaperText(text, budget).text;

      sawRest ||= out.includes("[… rest of Results not included …]");
      expect(out).not.toMatch(/\[Page \d+\]\s*\n+\[… rest of/);
    }

    expect(sawRest).toBe(true);
  });

  it("cuts mid-paragraph when a paragraph boundary would keep almost nothing", () => {
    // A one-line table caption, then one 18,000-character block.
    const text =
      part("Abstract", para("ABSTRACT", 300)) +
      part("Results", `Table 1. Scores by group\n\n${para("BLOCK", 18_000)}`) +
      part("Discussion", para("DISC", 300));
    const result = fitPaperText(text, 10_000);

    expect(result.readParts).toContain("results");
    expect(result.text.length).toBeGreaterThan(8_000);
    expect(result.text).toContain("[… rest of Results not included …]");
  });

  it("takes the title line after a plain CHAPTER line", () => {
    const body =
      `CHAPTER III\n\nMETHODOLOGY\n\n${P("M")}\n\n` +
      `CHAPTER IV\n\nPRESENTATION, ANALYSIS AND INTERPRETATION OF DATA\n\n${P("R")}\n\n` +
      `CHAPTER V\n\nSUMMARY, CONCLUSIONS AND RECOMMENDATIONS\n\n${P("D")}`;

    expect(sectionKinds(body)).toEqual(["methods", "results", "discussion"]);
  });

  it("leaves an unrecognised line after a plain CHAPTER line as text", () => {
    const sections = cardText.splitPaperSections(`CHAPTER II\n\nSome opening words here\n\n${P("X")}`);

    expect(sections).toHaveLength(1);
    expect(sections[0].heading).toBe("CHAPTER II");
  });

  it("prints a long heading in its marker exactly", () => {
    const heading =
      "Review of Related Literature on the Workload of Teachers in Public Schools in the Philippines and the Effects of Long Hours on Their Health and Classroom Practice";
    const text = fitPaperText(longPaper({ literatureHeading: heading }), 20_000).text;

    expect(heading.length).toBeGreaterThan(100);
    expect(text).toContain(`[${heading} not included]`);
  });
});

describe("fix round 2: numbering, prose lines and abstracts", () => {
  const P = (label: string) => para(label);

  it.each([
    ["IV. RESULTS with arabic children", [["IV. RESULTS", "R"], ["1. Profile", "A"], ["2. Workload", "B"]]],
    ["4. Results with restarted numbers", [["4. Results", "R"], ["1. Profile", "A"], ["2. Workload", "B"], ["3. Pay", "C"], ["4. Rest", "D"], ["5. Sleep", "E"]]],
    ["4. Results with lower roman children", [["4. Results", "R"], ["i. Profile", "A"], ["ii. Workload", "B"]]],
    ["IV. RESULTS with lettered children then I.", [["IV. RESULTS", "R"], ["A. One", "A"], ["B. Two", "B"], ["H. Eight", "C"], ["I. Nine", "D"]]],
  ])("keeps the children of %s in the results", (_name, headings) => {
    const body = (headings as string[][]).map(([h, label]) => part(h, P(label))).join("");

    expect(sectionKinds(body)).toEqual(["results"]);
  });

  it("still splits at the next number in the section's own series", () => {
    expect(sectionKinds(part("4. Results", P("R")) + part("5. Ethics", P("E")))).toEqual([
      "results",
      "other",
    ]);
    expect(sectionKinds(part("IV. RESULTS", P("R")) + part("V. Ethics", P("E")))).toEqual([
      "results",
      "other",
    ]);
    expect(sectionKinds(part("4. Results", P("R")) + part("5. References", P("E")))).toEqual([
      "results",
      "other",
    ]);
  });

  it.each([
    "Chapter 5 presents the summary, conclusions, and recommendations.",
    "Chapter 4 covers the analysis, findings, and discussion.",
    "Chapter 3 describes the research design, methods and instruments.",
  ])("does not take the prose line %j for a heading", (line) => {
    const body = part("Introduction", `${line}\n\n${P("I")}`) + part("Results", P("R"));

    expect(sectionHeadings(body)).toEqual(["Introduction", "Results"]);
  });

  it("keeps the real discussion when a thesis introduction describes its chapters", () => {
    const text = [
      part(
        "Introduction",
        "Chapter 5 presents the summary, conclusions, and recommendations.\n\n" + paras("INTRO", 2, 700),
      ),
      part("Definition of Terms", paras("DEF", 3, 3_000)),
      part("Methods", paras("METHODS", 2, 700)),
      part("Results", paras("RESULTS", 4, 1_500)),
      part("Discussion", paras("DISC", 3, 1_500)),
    ].join("");
    const result = fitPaperText(text, 20_000);

    expect(result.text).toContain("DISC-3");
    expect(result.text).toContain("RESULTS-4");
  });

  it("ends an abstract at an unrecognised heading", () => {
    const body = [
      part("Abstract", P("A")).replace("###", "##"),
      part("The Teacher Workload Problem", paras("PROBLEM", 3, 6_000)),
      part("Methods", P("M")),
      part("Results", P("R")),
      part("Discussion", P("D")),
    ].join("");

    expect(sectionKinds(body)).toEqual(["abstract", "other", "methods", "results", "discussion"]);
  });

  it("keeps all the results and discussion that fit after a long unrecognised section", () => {
    const text = [
      part("Abstract", para("ABSTRACT", 300)).replace("###", "##"),
      part("The Teacher Workload Problem", para("PROBLEM", 18_000)),
      part("Methods", paras("METHODS", 2, 700)),
      part("Results", paras("RESULTS", 3, 1_500)),
      part("Discussion", paras("DISC", 3, 1_500)),
    ].join("");
    const result = fitPaperText(text, 20_000);

    expect(result.text).toContain("RESULTS-3");
    expect(result.text).toContain("DISC-3");
  });

  it("keeps no experiment inside the abstract", () => {
    const experiment = (n: number) =>
      `### Experiment ${n}\n\n` +
      part("Method", paras(`M${n}`, 2, 1_500)).replace("###", "####") +
      part("Results", paras(`R${n}`, 2, 1_500)).replace("###", "####") +
      part("Discussion", paras(`D${n}`, 2, 1_500)).replace("###", "####");
    const body = `## Abstract\n\n${P("A")}\n\nIntroduction text with no heading.\n\n${[1, 2, 3].map(experiment).join("")}`;
    const [abstract] = cardText.splitPaperSections(body);

    expect(abstract.kind).toBe("abstract");
    expect(body.slice(abstract.start, abstract.end)).not.toContain("Experiment");
  });

  it("absorbs nothing into an abstract that would be over 5,000 characters", () => {
    const body = [
      part("Abstract", para("A", 300)).replace("###", "##"),
      part("Background", para("B", 3_000)).replace("###", "####"),
      part("Methods", para("M", 3_000)).replace("###", "####"),
      part("Introduction", P("I")),
      part("Methods", P("M2")),
      part("Results", P("R")),
    ].join("");
    const [abstract] = cardText.splitPaperSections(body);

    expect(abstract.end - abstract.start).toBeLessThan(1_000);
  });

  it.each([
    ["C. Results", "results"],
    ["A. Introduction", "introduction"],
    ["B. Methods", "methods"],
  ])("classifies the lettered heading %j by its words", (heading, kind) => {
    expect(cardText.classifyHeading(heading, false)).toBe(kind);
    expect(sectionKinds(part(heading, P("X")))).toEqual([kind]);
  });

  it.each([
    [["CHAPTER I", "THE PROBLEM AND ITS BACKGROUND", "Introduction"], ["other", "introduction"]],
    [["CHAPTER III", "RESEARCH PROCEDURES", "Research Design"], ["other", "methods"]],
    [["CHAPTER IV", "PRESENTATION, ANALYSIS AND", "INTERPRETATION OF DATA"], ["results"]],
  ])("joins or splits a chapter title as it reads: %j", (lines, kinds) => {
    const body = lines.map((line) => `### ${line}`).join("\n\n") + `\n\n${P("X")}`;

    expect(sectionKinds(body)).toEqual(kinds);
  });
});

describe("running headers and footers as real papers print them", () => {
  // Every page ends with a footer, then the next page's marker, its number and
  // its header, all stored as ### headings.
  const pageBreak = (page: number) =>
    `\n\n### SCHOOL OF COMPUTING\n\n[Page ${page}]\n\n${page - 1}\n\n### HOLY ANGEL UNIVERSITY\n\n`;

  function thesis(chapters = true) {
    let page = 1;
    const chapter = (number: number, title: string, label: string, count: number) => {
      const body = Array.from({ length: count }, (_, i) => {
        const text = para(`${label}-${i + 1}`, 1_500);

        return i % 2 === 1 ? text + pageBreak(++page) : `${text}\n\n`;
      }).join("");

      return `${chapters ? `### CHAPTER ${number}\n\n` : ""}### ${title}\n\n${body}`;
    };

    return [
      chapter(1, "Introduction", "INTRO", 3),
      chapter(2, "Review of Related Literature", "LIT", 10),
      chapter(3, "Methodology", "METHODS", 2),
      chapter(4, "Presentation, Analysis and Interpretation of Data", "RESULTS", 5),
      chapter(5, "Summary, Conclusions and Recommendations", "DISC", 4),
    ].join("");
  }

  it("makes no section of a header or footer printed on every page", () => {
    const headings = sectionHeadings(thesis());

    expect(headings.some((h) => /SCHOOL OF COMPUTING|HOLY ANGEL/.test(h))).toBe(false);
    expect(sectionKinds(thesis())).toEqual([
      "introduction",
      "literature",
      "methods",
      "results",
      "discussion",
    ]);
  });

  it("makes no section of them where the headings are not under chapter lines", () => {
    expect(sectionHeadings(thesis(false)).some((h) => /SCHOOL OF COMPUTING|HOLY ANGEL/.test(h))).toBe(false);
    expect(sectionKinds(thesis(false))).toEqual([
      "introduction",
      "literature",
      "methods",
      "results",
      "discussion",
    ]);
  });

  it("keeps the results and discussion whole from such a thesis", () => {
    const result = fitPaperText(thesis(), 20_000);

    expect(result.text).toContain("RESULTS-5");
    expect(result.text).toContain("DISC-4");
    expect(result.readParts).toEqual(expect.arrayContaining(["results", "discussion"]));
  });

  it("treats a footer whose number changes, printed before the page marker, as a running line", () => {
    const page = (n: number) => `\n\n### DOI: https://doi.org/10.63665/temj Page | ${600 + n}\n\n[Page ${n}]\n\n`;
    const body =
      part("Abstract", para("A")).trimEnd() +
      page(2) +
      part("Introduction", para("I")).trimEnd() +
      page(3) +
      part("Results", para("R")).trimEnd() +
      page(4) +
      part("Discussion", para("D"));

    expect(sectionHeadings(body)).toEqual(["Abstract", "Introduction", "Results", "Discussion"]);
  });

  it("treats exact repeats as running lines even with no page markers at all", () => {
    const line = "\n\n### Journal of Teaching and Learning\n\n";
    const body =
      part("Results", para("R1")).trimEnd() + line + para("R2") + line + para("R3") + line + para("R4") + "\n\n" +
      part("Discussion", para("D"));

    expect(sectionHeadings(body)).toEqual(["Results", "Discussion"]);
  });

  it("keeps Experiment 1, 2 and 3 mid-page as three headings", () => {
    const body = [1, 2, 3].map((n) => part(`Experiment ${n}`, para(`E${n}`))).join("");

    expect(sectionHeadings(body)).toEqual(["Experiment 1", "Experiment 2", "Experiment 3"]);
  });
});

describe("fix round 3: the main section's number", () => {
  const layout = (headings: string[]) => headings.map((h, i) => part(h, para(`S${i}`))).join("");

  it.each([
    [["3. Methods", "3.1 Research Design", "4. What the Teachers Said", "5. Discussion"], ["methods", "methods", "other", "discussion"]],
    [["1. Introduction", "1.1 Background", "2. The Workload Problem", "3. Methods"], ["introduction", "introduction", "other", "methods"]],
    [["2. Related Work", "2.1 Conceptual Framework", "3. The Teacher Workload Survey"], ["literature", "literature", "other"]],
    [["II. RELATED WORK", "A. Conceptual Framework", "III. THE TEACHER SURVEY"], ["literature", "literature", "other"]],
    [["5. Discussion", "5.1 Implications", "6. Ethical Considerations"], ["discussion", "discussion", "other"]],
  ])("starts the next main section after a recognised subsection: %j", (headings, kinds) => {
    expect(sectionKinds(layout(headings))).toEqual(kinds);
  });

  it.each([
    [["IV. RESULTS", "A. Findings", "B. Workload", "C. Sleep"], ["results", "results"]],
    [["V. DISCUSSION", "A. Implications", "B. Comparison"], ["discussion", "discussion"]],
    [["CHAPTER V", "A. Summary of Findings", "B. Conclusions", "C. Recommendations"], ["other", "discussion", "discussion"]],
    [["CHAPTER V", "1. Summary of Findings", "2. Conclusions", "3. Recommendations"], ["other", "discussion", "discussion"]],
    [["5. Discussion", "5.1 Summary of Findings", "5.2 Comparison with Prior Work"], ["discussion", "discussion"]],
    [["5. Discussion", "5.2 Conclusions", "5.3 Recommendations"], ["discussion", "discussion"]],
  ])("keeps unrecognised subsections inside findings: %j", (headings, kinds) => {
    expect(sectionKinds(layout(headings))).toEqual(kinds);
  });

  it("still splits lettered main sections", () => {
    expect(sectionKinds(layout(["C. Results", "D. Ethics"]))).toEqual(["results", "other"]);
  });

  it("does not take a plain lettered line in the text for a heading", () => {
    const body = part("Introduction", `A. Background\n\n${para("I")}`);

    expect(sectionHeadings(body)).toEqual(["Introduction"]);
  });
});

describe("fix round 4: what may set the main section's number", () => {
  const layout = (headings: string[]) => headings.map((h, i) => part(h, para(`S${i}`))).join("");

  it.each([
    "J. Reyes and M. Santos",
    "V. Reyes and M. Santos",
    "2026 International Conference on Education",
    "3 College of Education, Angeles City",
    "1 Department of Education, Angeles City",
  ])("does not take the title page line %j for a section number", (line) => {
    const arabic = [line, "Abstract", "1. Introduction", "3. Methods", "4. What the Teachers Said", "5. Discussion"];
    const roman = [line, "Abstract", "I. INTRODUCTION", "III. METHODS", "IV. WHAT THE TEACHERS SAID", "V. DISCUSSION"];
    const kinds = ["other", "abstract", "introduction", "methods", "other", "discussion"];

    expect(sectionKinds(layout(arabic))).toEqual(kinds);
    expect(sectionKinds(layout(roman))).toEqual(kinds);
    // With no Abstract heading between, as when it was extracted as plain text.
    expect(sectionKinds(layout(arabic.filter((h) => h !== "Abstract")))).toEqual(
      kinds.filter((kind) => kind !== "abstract"),
    );
    expect(sectionKinds(layout([line, "Methods", "Results", "1. Workload", "2. Sleep", "3. Pay", "Discussion"]))).toEqual([
      "other",
      "methods",
      "results",
      "discussion",
    ]);
  });

  it.each([
    // A recognised later number ends the restarted 1., 2. of the section before.
    [["2. Related Work", "1. Workload", "2. Burnout", "3. Methods", "4. What the Teachers Said"], ["literature", "methods", "other"]],
    [
      ["3. Methods", "1. Sampling", "2. Coding", "4. Results", "5. Coping Strategies", "6. Discussion", "7. Ethics"],
      ["methods", "results", "other", "discussion", "other"],
    ],
    // So does one with the number an inner heading had already reached.
    [
      ["2. Related Work", "1. Workload", "2. Burnout", "3. Conceptual Framework", "3. Methods", "4. What the Teachers Said", "5. Discussion"],
      ["literature", "literature", "methods", "other", "discussion"],
    ],
    [["1. Introduction", "1. Background", "2. The Gap", "2. Methods", "3. What the Teachers Said"], ["introduction", "introduction", "methods", "other"]],
    // The next main number, when it does not just carry on the inner numbers.
    [["3. Methods", "1. Sampling", "2. Coding", "4. What the Teachers Said", "5. Discussion"], ["methods", "other", "discussion"]],
    [["4. Results", "1. Profile", "2. Workload", "5. Sleep"], ["results", "other"]],
    [["4. Results", "1. Profile", "2. Workload", "3. Pay", "4. Rest", "5. Sleep", "5. Discussion", "6. Ethics"], ["results", "discussion", "other"]],
  ])("tells the next main section from the inner numbers: %j", (headings, kinds) => {
    expect(sectionKinds(layout(headings))).toEqual(kinds);
  });

  it.each([
    // The first recognised heading may be a subsection of an unrecognised one.
    [["Abstract", "1. The Problem", "1.1 Background", "2. What the Teachers Said", "3. Discussion"], ["abstract", "other", "introduction", "other", "discussion"]],
    [["Abstract", "I. THE PROBLEM", "A. Background", "II. WHAT THE TEACHERS SAID", "III. DISCUSSION"], ["abstract", "other", "introduction", "other", "discussion"]],
    [["Abstract", "1. The Problem", "1.1 Scope", "2. Methods"], ["abstract", "other", "methods"]],
    // A section's heading printed again at the top of its next page.
    [["4. Results", "4 RESULTS", "5. Coping Strategies", "6. Discussion"], ["results", "results", "other", "discussion"]],
    [["1. Introduction", "1 INTRODUCTION", "2. The Problem", "3. Methods"], ["introduction", "introduction", "other", "methods"]],
    // Numbers under a chapter line are never chapters, however high they run.
    [["Chapter 4", "1. Profile", "2. Pay", "3. Sleep", "4. Rest", "5. Implications", "6. Coping"], ["results", "discussion"]],
    // A book chapter with its own "1. Introduction" is numbered like a paper.
    [
      ["Chapter 1", "Teacher Workload", "1. Introduction", "2. The Problem", "3. Methods", "4. What the Teachers Said", "5. Discussion"],
      ["other", "introduction", "other", "methods", "other", "discussion"],
    ],
    [["Chapter 7", "1. Introduction", "2. Methods", "3. What the Teachers Said", "4. Discussion"], ["other", "introduction", "methods", "other", "discussion"]],
  ])("finds the main section around a subsection: %j", (headings, kinds) => {
    expect(sectionKinds(layout(headings))).toEqual(kinds);
  });

  it("keeps or reports a findings section that only its number gives away", () => {
    const text = [
      part("3 College of Education, Angeles City", "Santos, A."),
      part("Abstract", paras("ABSTRACT", 1, 1_000)),
      part("3. Methods", paras("METHODS", 2, 1_000)),
      part("1. Sampling", paras("SAMPLING", 2, 1_000)),
      part("2. Coding", paras("CODING", 2, 1_000)),
      part("4. What the Teachers Said", paras("SAID", 4, 1_500)),
      part("5. Discussion", paras("DISC", 8, 1_500)),
    ].join("");
    const roomy = fitPaperText(text, 22_000);
    const tight = fitPaperText(text, 14_000);

    // The rest of the methods comes first, so what this section loses is reported.
    expect(roomy.text).toContain("CODING-2");
    expect(roomy.text).toContain("SAID-1");
    expect(roomy.text).toContain("[… rest of 4. What the Teachers Said not included …]");
    expect(roomy.readParts).toContain("other");
    expect(roomy.skippedParts).toContain("other");
    expect(tight.text).toContain("[4. What the Teachers Said not included]");
    expect(tight.skippedParts).toContain("other");
  });
});

describe("fix round 4: a results section's own introduction", () => {
  // A heading may carry its own #s; the rest are ###.
  const layout = (headings: string[]) =>
    headings.map((h, i) => (h.startsWith("#") ? `${h}\n\n${para(`S${i}`)}\n\n` : part(h, para(`S${i}`)))).join("");

  it.each([
    [["CHAPTER IV", "RESULTS AND DISCUSSION", "4.1 Introduction", "4.2 Teacher Load", "4.3 Sleep", "CHAPTER V", "Conclusions"], ["results", "results", "other", "discussion"]],
    [["CHAPTER IV", "1. Introduction", "2. Teacher Load", "3. Sleep"], ["results"]],
    [["4. Results", "4.1 Background", "4.2 Teacher Load", "5. Discussion"], ["results", "discussion"]],
    [["4. Results", "1. Background", "2. Teacher Load", "5. Discussion"], ["results", "discussion"]],
    [["5. Discussion", "5.1 Summary", "5.2 Comparison", "6. Ethics"], ["discussion", "other"]],
    [["IV. RESULTS", "A. Research Design", "B. Teacher Load", "V. DISCUSSION", "A. Theoretical Framework", "B. Meaning"], ["results", "discussion"]],
    [["## Results", "### Background", "### Teacher Load", "## Discussion"], ["results", "discussion"]],
  ])("stays with the results or discussion: %j", (headings, kinds) => {
    expect(sectionKinds(layout(headings))).toEqual(kinds);
  });

  it.each([
    // Printed after the discussion, at the same level or as the next number.
    [["Results", "Discussion", "Methods"], ["results", "discussion", "methods"]],
    [["3. Results", "4. Discussion", "5. Methods"], ["results", "discussion", "methods"]],
    [["Method", "Results", "Method", "Results", "Discussion"], ["methods", "results", "methods", "results", "discussion"]],
    [["#### Discussion", "### Methods"], ["discussion", "methods"]],
    // Subsections that were sections of their own still are.
    [["4. Results", "4.1 Findings", "5. Discussion", "5.1 Limitations", "5.2 Implications"], ["results", "results", "discussion", "limitations", "discussion"]],
  ])("does not take in a section of its own: %j", (headings, kinds) => {
    expect(sectionKinds(layout(headings))).toEqual(kinds);
  });

  it("does not deepen a markdown heading under a plain numbered one", () => {
    const body = `4. Discussion\n\n${para("D")}\n\n${part("Methods", para("M"))}`;

    expect(sectionKinds(body)).toEqual(["discussion", "methods"]);
  });

  it("starts the paper again after a numbered contents list", () => {
    const contents = ["1. Introduction", "2. Methods", "3. What the Teachers Said", "4. Discussion"];
    const body = contents.map((h) => `### ${h}\n\n`).join("") + layout([...contents, "5. Ethics"]);
    const kinds = ["introduction", "methods", "other", "discussion"];

    expect(sectionKinds(body)).toEqual([...kinds, ...kinds, "other"]);
  });

  it("splits at a later number when the one before it is missing", () => {
    expect(sectionKinds(layout(["3. Methods", "5. What the Teachers Said", "6. Discussion"]))).toEqual(["methods", "other", "discussion"]);
    expect(sectionKinds(layout(["3. Methods", "3.1 Sampling", "5. What the Teachers Said"]))).toEqual(["methods", "other"]);
    expect(sectionKinds(layout(["3. Methods", "1. Sampling", "2. Coding", "5. Ethics"]))).toEqual(["methods"]);
  });

  it("does not take a year or a page number for a section number", () => {
    expect(sectionKinds(layout(["4. Results", "2019 cohort", "2020 cohort", "5. Coping", "6. Discussion"]))).toEqual(["results", "other", "discussion"]);
    expect(sectionKinds(layout(["3. Methods", "120 Journal of Education", "4. What the Teachers Said"]))).toEqual(["methods", "other"]);
  });

  it("keeps the findings of a results chapter that opens with an introduction", () => {
    const text = [
      part("Introduction", paras("INTRO", 3, 1_500)),
      part("Review of Related Literature", paras("LIT", 10, 2_000)),
      "### CHAPTER IV\n\n### RESULTS AND DISCUSSION\n\n",
      part("4.1 Introduction", paras("OPENING", 2, 500)),
      part("4.2 Teacher Load", paras("LOAD", 4, 1_500)),
      part("4.3 Sleep", paras("SLEEP", 2, 1_500)),
      "### CHAPTER V\n\n### Conclusions\n\n" + paras("DISC", 2, 1_000),
    ].join("");
    const result = fitPaperText(text, 20_000);

    expect(result.text).toContain("LOAD-4");
    expect(result.text).toContain("SLEEP-2");
    expect(result.skippedParts).not.toContain("results");
  });
});

describe("a methods or literature section's own introduction", () => {
  const layout = (headings: string[]) =>
    headings.map((h, i) => (h.startsWith("#") ? `${h}\n\n${para(`S${i}`)}\n\n` : part(h, para(`S${i}`)))).join("");

  it.each([
    [["Chapter 3 Methodology", "3.1 Introduction", "3.2 Participants", "3.3 Analysis", "Chapter 4 Results"], ["methods", "results"]],
    [["Chapter 3 Methodology", "1. Introduction", "2. Participants", "3. Analysis", "Chapter 4 Results"], ["methods", "results"]],
    [["3. Methods", "3.1 Background", "3.2 Participants", "4. Results"], ["methods", "results"]],
    [["III. METHODS", "A. Background", "B. Participants", "IV. RESULTS"], ["methods", "results"]],
    [["## Methods", "### Background", "### Participants", "## Results"], ["methods", "results"]],
    [["Chapter 2 Review of Related Literature", "2.1 Introduction", "2.2 Foreign Studies", "Chapter 3 Methodology"], ["literature", "methods"]],
    [["2. Related Work", "2.1 Summary", "2.2 Workload", "3. Methods"], ["literature", "methods"]],
  ])("stays with the section: %j", (headings, kinds) => {
    expect(sectionKinds(layout(headings))).toEqual(kinds);
  });

  it.each([
    // The paper's own introduction, at the same level or as a main number.
    [["Related Work", "Introduction", "Methods"], ["literature", "introduction", "methods"]],
    [["1. Related Work", "2. Background", "3. Methods"], ["literature", "introduction", "methods"]],
    // A method or a framework inside the other still starts its own section.
    [["2. Related Work", "2.1 Research Design", "3. Methods", "3.1 Conceptual Framework", "3.2 Participants"], ["literature", "methods", "methods", "literature"]],
    [["Chapter 7 Teacher Workload", "1. Introduction", "2. The Problem", "3. Methods", "4. What the Teachers Said"], ["other", "introduction", "other", "methods", "other"]],
  ])("does not take in a section of its own: %j", (headings, kinds) => {
    expect(sectionKinds(layout(headings))).toEqual(kinds);
  });

  it("sends the participants of a methods chapter, and says the methods were read", () => {
    const text = [
      part("Abstract", paras("ABSTRACT", 1, 1_000)),
      "### CHAPTER II\n\n### REVIEW OF RELATED LITERATURE\n\n",
      part("2.1 Introduction", paras("LITOPENING", 1, 500)),
      part("2.2 Foreign Studies", paras("LIT", 10, 2_000)),
      "### CHAPTER III\n\n### METHODOLOGY\n\n",
      part("3.1 Introduction", paras("OPENING", 1, 300)),
      part("3.2 Participants", paras("PARTICIPANTS", 1, 500)),
      part("3.3 Analysis", paras("ANALYSIS", 4, 700)),
      "### CHAPTER IV\n\n### RESULTS AND DISCUSSION\n\n" + paras("RESULTS", 8, 1_500),
    ].join("");
    const result = fitPaperText(text, 20_000);

    expect(result.text).toContain("PARTICIPANTS-1");
    expect(result.readParts).toEqual(expect.arrayContaining(["methods", "results"]));
    expect(result.readParts).not.toContain("introduction");
    expect([...result.readParts!, ...result.skippedParts!]).toContain("literature");
  });
});

describe("a paper with thousands of headings", () => {
  const withHeadings = (count: number) =>
    part("Abstract", paras("ABSTRACT", 1, 1_000)) +
    part("Results", paras("RESULTS", 8, 1_500)) +
    part("Discussion", paras("DISC", 4, 1_500)) +
    "### abc\n".repeat(count) +
    `\n${paras("END", 4, 1_500)}`;

  it("is read by section while the headings are few enough to be a paper's", () => {
    expect(fitPaperText(withHeadings(1_000), 20_000).readParts).toContain("results");
  });

  // The extraction limit leaves room for this many. Comparing them with each
  // other takes a minute, so without the cap this fails on its time limit.
  it.each([3_001, 35_000])("is cut to its start and end at %i headings", (count) => {
    const text = withHeadings(count);

    expect(text.length).toBeLessThanOrEqual(400_000);

    const result = fitPaperText(text, 20_000);

    expect(result).toEqual(cardText.fitPaperEnds(text, 20_000));
    expect(result.readParts).toBeNull();
    expect(cardText.splitPaperSections(text)).toEqual([{ heading: "", kind: "other", start: 0, end: text.length }]);
  }, 5_000);
});

// Each of these took over ten seconds when every heading or paragraph went back
// over the text before it. They check the reading; the time limit is only a bound.
describe("odd text that must not hold up a request", () => {
  const SLOW = 10_000;
  const opening = part("Abstract", paras("ABSTRACT", 1, 1_000)) + part("Results", paras("RESULTS", 8, 1_500));

  it("reads a paper with long gaps between thousands of headings", () => {
    const gaps = Array.from({ length: 2_900 }, (_, i) => `### a ${i}${"\n".repeat(120)}`).join("");
    const text = `${opening}${part("Discussion", paras("DISC", 2, 1_500))}${gaps}`;

    expect(sectionKinds(text)).toEqual(["abstract", "results", "discussion"]);
  }, SLOW);

  it("reads a paper with one endless heading", () => {
    const text = `${opening}### a${".".repeat(60_000)}x\n\n${part("Discussion", paras("DISC", 2, 1_500))}`;
    const result = fitPaperText(text, 20_000);

    expect(sectionHeadings(text)).toEqual(["Abstract", "Results", "Discussion"]);
    expect(result.text).toContain("RESULTS-8");
    expect(result.text).toContain("DISC-2");
  }, SLOW);

  it("cuts results made of thousands of tiny paragraphs", () => {
    const text = `${part("Results", `RESULTS-1\n\n${"#\n\n".repeat(45_000)}`)}${part("Discussion", paras("DISC", 1, 1_000))}`;
    const result = fitPaperText(text, 79_999);

    expect(result.text.length).toBeLessThanOrEqual(79_999);
    // As one check each, so a failure does not print the whole text.
    expect(result.text.startsWith("### Results\n\nRESULTS-1\n\n#\n\n#")).toBe(true);
    expect(result.text.endsWith("#\n\n[… rest of Results not included …]\n\n[Discussion not included]")).toBe(true);
    expect(result.text.length).toBeGreaterThan(79_900);
  }, SLOW);

  it("drops thousands of page markers at the end of a section", () => {
    const text = `${opening}${"[Page 2]\n\n".repeat(34_000)}${part("Discussion", paras("DISC", 2, 1_500))}`;
    const result = fitPaperText(text, 20_000);

    expect(result.readParts).toEqual(["abstract", "results", "discussion"]);
    // The one left is the page the discussion is on.
    expect(result.text.match(/\[Page 2\]/g)).toHaveLength(1);
    expect(result.text).toMatch(/\[Page 2\]\n\n### Discussion/);
  }, SLOW);

  it("ends a chapter's title after a few lines", () => {
    const lines = Array.from({ length: 1_900 }, (_, i) => `Line ${i}${" .".repeat(90)}`);
    const text = `${opening}### CHAPTER V\n${lines.map((line) => `### ${line}\n`).join("")}\n${para("X")}`;

    expect(sectionHeadings(text)).toEqual(["Abstract", "Results", `CHAPTER V ${lines.slice(0, 5).join(" ")}`]);
  }, SLOW);

  it("keeps thousands of headings under a methods heading with no text yet", () => {
    const headings = Array.from({ length: 2_900 }, (_, i) => `### Topic ${i.toString(26)}${"\n".repeat(120)}`).join("");
    const text = `### Methods\n${headings}${opening}`;

    expect(sectionKinds(text)).toEqual(["methods", "abstract", "results"]);
    expect(fitPaperText(text, 20_000).text).toContain("RESULTS-8");
  }, SLOW);

  it("takes a markdown line over 200 characters for text", () => {
    const heading = (length: number) => "Results and ".padEnd(length, "x");
    const body = (length: number) => part("Introduction", para("I")) + part(heading(length), para("R"));

    expect(sectionHeadings(body(200))).toEqual(["Introduction", heading(200)]);
    expect(sectionHeadings(body(201))).toEqual(["Introduction"]);
  });

  it("counts such a line as the text of its section", () => {
    const text =
      `### Results\n\n### ${para("RESULTS-1", 9_000)}\n\n` +
      part("Discussion", paras("DISC", 2, 1_500)) +
      part("Appendix A", paras("APP", 20, 1_500));
    const result = fitPaperText(text, 20_000);

    expect(result.text).toContain("RESULTS-1");
    expect(result.readParts).toContain("results");
  });
});

describe("a Data Analysis heading, which names a method as often as a finding", () => {
  const split = (body: string) => cardText.splitPaperSections(body).map((s) => `${s.kind}: ${s.heading}`);
  const start = part("Introduction", para("I"));

  it.each(["Data Analysis", "Analysis of Data"])("is the results of a paper with no other results heading: %s", (heading) => {
    const body = start + part("Methods", para("M")) + part(heading, para("R")) + part("Discussion", para("D"));

    expect(split(body)).toEqual([
      "introduction: Introduction",
      "methods: Methods",
      `results: ${heading}`,
      "discussion: Discussion",
    ]);
  });

  it("is the results when it titles a chapter", () => {
    const body =
      part("CHAPTER III", para("M")).replace("CHAPTER III", "CHAPTER III\n\n### RESEARCH METHODOLOGY") +
      part("CHAPTER IV", para("R")).replace("CHAPTER IV", "CHAPTER IV\n\n### DATA ANALYSIS") +
      part("CHAPTER V", para("D")).replace("CHAPTER V", "CHAPTER V\n\n### DISCUSSION OF FINDINGS");

    expect(split(body)).toEqual([
      "methods: CHAPTER III RESEARCH METHODOLOGY",
      "results: CHAPTER IV DATA ANALYSIS",
      "discussion: CHAPTER V DISCUSSION OF FINDINGS",
    ]);
  });

  it.each([
    ["numbered inside the methods", "### 3. Methods", "### 3.4 Data Analysis", "### 4. What the teachers said"],
    ["lettered inside the methods", "### III. Methods", "### C. Data Analysis", "### IV. What the teachers said"],
    ["deeper than the methods", "## Methods", "### Data Analysis", "## What the teachers said"],
    ["numbered under an unrecognised title", "### 3. The Study", "### 3.4 Data Analysis", "### 4. What the teachers said"],
  ])("stays in the methods when it is %s", (_, methods, analysis, next) => {
    const body = [methods, analysis, next].map((h) => `${h}\n\n${para("X")}\n\n`).join("");

    expect(split(body)).toEqual([`${methods.includes("Study") ? "other" : "methods"}: ${methods.replace(/^#+ /, "")}`, `other: ${next.replace(/^#+ /, "")}`]);
  });

  it.each([
    ["### 3. Methods", "### 3.1 Conceptual Framework", "### 3.4 Data Analysis", "### 4. Teachers' Voices"],
    ["### III. Methods", "### B. Theoretical Framework", "### C. Data Analysis", "### IV. Teachers' Voices"],
  ])("is not the results when another part of the methods comes between: %s, %s", (...headings) => {
    const body = headings.map((h) => `${h}\n\n${para("X")}\n\n`).join("");

    expect(sectionKinds(body)).not.toContain("results");
  });

  it("is not the results of a thesis whose chapter four presents and discusses them", () => {
    const body =
      part("CHAPTER III: METHODOLOGY", para("M")) +
      part("Research Design", para("RD")) +
      part("Data Analysis", para("A")) +
      part("CHAPTER IV: PRESENTATION AND DISCUSSION OF RESULTS", para("R"));

    expect(split(body).filter((s) => s.startsWith("results"))).toEqual([
      "results: CHAPTER IV: PRESENTATION AND DISCUSSION OF RESULTS",
    ]);
  });

  it.each([
    ["on one line", "CHAPTER IV: DISCUSSION OF FINDINGS"],
    ["on the line after", "CHAPTER IV\n\n### DISCUSSION OF FINDINGS"],
  ])("is not the results of a thesis whose chapter four discusses them, titled %s", (_, chapter) => {
    const body =
      part("CHAPTER III: METHODOLOGY", para("M")) +
      part("Research Design", para("RD")) +
      part("Data Analysis", para("A")) +
      part(chapter, para("R")) +
      part("CHAPTER V: SUMMARY, CONCLUSIONS AND RECOMMENDATIONS", para("D"));
    const kinds = split(body).filter((s) => /^(?:results|discussion)/.test(s));

    expect(kinds).toEqual([
      `results: ${chapter.replace("\n\n###", "")}`,
      "discussion: CHAPTER V: SUMMARY, CONCLUSIONS AND RECOMMENDATIONS",
    ]);
  });

  it("does not move the main section numbers on from a list in the methods", () => {
    const body =
      part("2. Methods", `${para("M")}\n\n1. Sampling\n\n2. Instruments\n\n3. Data analysis\n\n${para("STEP")}`) +
      part("3. Teachers' Voices", para("V")) +
      part("4. Results", para("R"));

    expect(split(body)).toEqual(["methods: 2. Methods", "other: 3. Teachers' Voices", "results: 4. Results"]);
  });

  it.each(["2. Data analysis, done in SPSS by two coders.", "2. Data analysis."])("is not a sentence in a list: %s", (line) => {
    const body = part("Methods", `${para("M")}\n\n${line}\n\n${para("STEP")}`) + part("Discussion", para("D"));

    expect(split(body)).toEqual(["methods: Methods", "discussion: Discussion"]);
  });

  it("is not the results of a paper whose Results come later", () => {
    const body =
      start + part("Methods", para("M")) + part("Participants", para("P")) + part("Data Analysis", para("A")) + part("Results", para("R"));

    expect(split(body).filter((s) => s.startsWith("results"))).toEqual(["results: Results"]);
  });

  it("is not the results of a paper that prints its methods last", () => {
    const body =
      start + part("Results", para("R")) + part("Discussion", para("D")) + part("Methods", para("M")) + part("Data Analysis", para("A"));

    expect(split(body).filter((s) => s.startsWith("results"))).toEqual(["results: Results"]);
  });

  it("does not end the methods when it is a plain numbered step in them", () => {
    const body =
      part("3. Methods", `${para("M")}\n\n4. Data analysis\n\n${para("STEP")}`) + part("4. Results", para("R"));

    expect(split(body)).toEqual(["methods: 3. Methods", "results: 4. Results"]);
  });
});

describe("the start of the methods, before the discussion", () => {
  it("keeps it and all of the results, and shortens the discussion at a paragraph", () => {
    const result = fitPaperText(longDiscussionPaper(), 20_000);
    const { text } = result;
    const methods = text.split("### Methods")[1]?.split("### Results")[0] ?? "";
    const discussion = text.split("### Discussion")[1] ?? "";
    const marker = "[… rest of Discussion not included …]";

    expect(longDiscussionPaper().length).toBeGreaterThan(40_000);
    expect(text.length).toBeLessThanOrEqual(20_000);
    // The two 700-character paragraphs that fit in the first 1,500 characters.
    expect(methods).toContain(paras("METHODS", 2, 700));
    expect(text).toContain(paras("RESULTS", 6, 1_500));
    expect(text).not.toContain("rest of Results");
    // Whole paragraphs from the start of the discussion, then the marker.
    expect(discussion.trim()).toBe(`${paras("DISC", 4, 1_700)}\n\n${marker}`);
    expect(result.readParts).toEqual(expect.arrayContaining(["methods", "results", "discussion"]));
    expect(result.skippedParts).toContain("discussion");
    expect(result.skippedParts).not.toContain("methods");
  });

  // A thesis prints its research design under its own heading, and each
  // experiment has its own method: 1,500 characters each would add up.
  const severalMethods = (first: number, discussion = 9) =>
    part("Abstract", paras("ABSTRACT", 1, 1_500), 1) +
    part("Research Methodology", paras("METHODA", 1, first), 2) +
    part("Research Design", paras("METHODB", 4, 700), 3) +
    part("Materials and Methods", paras("METHODC", 4, 700), 4) +
    part("Results", paras("RESULTS", 6, 1_500), 5) +
    part("Discussion", paras("DISC", discussion, 1_700), 8) +
    part("Appendix A", paras("APP", 12, 1_500), 9);

  it("is 1,500 characters for all the methods sections together", () => {
    const result = fitPaperText(severalMethods(600), 19_000);
    const { text } = result;

    expect(text).toContain(para("METHODA-1", 600));
    expect(text).toContain(para("METHODB-1", 700));
    expect(text).toContain("[Materials and Methods not included]");
    expect(text).toContain(paras("DISC", 4, 1_700));
    // A methods section was left out, and the card says so.
    expect(result.readParts).toContain("methods");
    expect(result.skippedParts).toContain("methods");
  });

  it("adds the methods sections it left out once the discussion is in", () => {
    const result = fitPaperText(severalMethods(1_480, 3), 23_500);
    const { text } = result;

    expect(text.length).toBeLessThanOrEqual(23_500);
    expect(text).toContain(paras("DISC", 3, 1_700));
    expect(text).toContain(paras("METHODB", 4, 700));
    expect(text).toContain(paras("METHODC", 4, 700));
    expect(text).not.toContain("APP-1");
    expect(result.skippedParts).not.toContain("methods");
  });

  it("does not take space from the results", () => {
    const { text } = fitPaperText(hugeResultsPaper(), 20_000);

    // As many 3,000-character paragraphs as there is room for after the abstract.
    expect(text).toContain(paras("RESULTS", 6, 3_000));
  });
});

describe("the rest of the methods, in the space that is left", () => {
  const withMethods = (methods: string, last = part("Appendix A", paras("APP", 5, 1_000), 9)) =>
    part("Abstract", paras("ABSTRACT", 1, 1_000), 1) +
    part("Introduction", paras("INTRO", 2, 1_000), 2) +
    part("Methods", methods, 3) +
    part("Results", paras("RESULTS", 4, 1_500), 6) +
    part("Discussion", paras("DISC", 2, 1_500), 8) +
    last;

  it("keeps the whole methods when they fit, before the literature review", () => {
    const result = fitPaperText(longPaper(), 20_500);

    expect(result.text).toContain("METHODS-4");
    expect(result.text).not.toContain("rest of Methods");
    expect(result.text).not.toContain("LIT-1");
    expect(result.readParts).toEqual(["abstract", "introduction", "methods", "results", "discussion"]);
  });

  it("fills with methods before other sections, and says where they were cut", () => {
    const { text } = fitPaperText(withMethods(paras("METHODS", 12, 1_000)), 20_000);

    expect(text.length).toBeLessThanOrEqual(20_000);
    expect(text.length).toBeGreaterThan(18_500);
    expect(text).toContain("METHODS-7");
    expect(text).toContain("[… rest of Methods not included …]");
    expect(text).not.toContain("APP-1");
    expect(text).toContain("[Appendix A not included]");
  });

  it("leaves what the methods did not need to the other sections", () => {
    const { text } = fitPaperText(withMethods(paras("METHODS", 4, 1_000)), 20_000);

    expect(text).toContain("METHODS-4");
    expect(text).toContain("APP-1");
  });

  it("puts the findings, the discussion and the limitations first", () => {
    const body = withMethods(paras("METHODS", 30, 1_000), part("Limitations", paras("LIMITS", 1, 1_500), 9));
    const { text } = fitPaperText(body, 15_000);

    for (const kept of [
      paras("RESULTS", 4, 1_500),
      paras("DISC", 2, 1_500),
      paras("LIMITS", 1, 1_500),
      para("METHODS-1", 1_000),
    ]) {
      expect(text).toContain(kept);
    }
  });

  it("says the introduction was cut when only a scrap of its first paragraph fits", () => {
    const cut = fitPaperText(longPaper(), 19_000);
    const whole = fitPaperText(longPaper(), 20_500);

    expect(cut.text).toContain("INTRO-1");
    expect(cut.text).not.toContain(para("INTRO-1", 1_400));
    expect(cut.readParts).toContain("introduction");
    expect(cut.skippedParts).toContain("introduction");
    expect(whole.text).toContain(para("INTRO-1", 1_400));
    expect(whole.skippedParts).toEqual(["literature"]);
  });

  it("comes before the introduction", () => {
    // Room for the rest of the methods or for the introduction, not for both.
    const { text } = fitPaperText(withMethods(paras("METHODS", 3, 1_000)), 13_700);

    expect(text).toContain(paras("METHODS", 3, 1_000));
    expect(text).not.toContain("rest of Methods");
    expect(text).not.toContain(para("INTRO-1", 1_000));
  });

  it("never exceeds the budget, and never keeps less of the methods than the first pass", () => {
    const body = withMethods(`${paras("METHODS", 1, 1_400)}\n\n${para("BLOCK", 9_000)}`);

    for (let budget = 12_500; budget <= 22_000; budget += 250) {
      const { text } = fitPaperText(body, budget);

      expect(text.length).toBeLessThanOrEqual(budget);
      expect(text).toContain("METHODS-1");
    }
  });
});

describe("page numbers, headers and footers are not a section's text", () => {
  const FOOTER = "Journal of Teacher Research - for review only Page";
  // A paper as extraction leaves it: the footer, then the page marker.
  const paged = (intro: string) =>
    part("Abstract", `${paras("ABSTRACT", 1, 1_000)}\n\n${FOOTER} 1`, 1) +
    intro +
    part("Methods", `${paras("METHODS", 2, 1_000)}\n\n${FOOTER} 4`, 4) +
    part("Results", `${paras("RESULTS", 5, 1_500)}\n\n${FOOTER} 5`, 5) +
    part("Discussion", `${paras("DISC", 2, 1_500)}\n\n${FOOTER} 6`, 6) +
    part("Appendix A", paras("APP", 12, 1_500), 7);
  const introOf = (body: string) => {
    const result = fitPaperText(body, 20_000);

    return { result, intro: result.text.split("### Introduction")[1]?.split("### Methods")[0] ?? "" };
  };

  it.each([
    ["a page number", "3"],
    ["a page number with its label", "Page 3"],
    ["a page number between dashes", "- 3 -"],
    ["a page number and the count", "3 of 12"],
    ["a footer", `${FOOTER} 3`],
    ["a footer and a page number", `${FOOTER} 3\n\n3`],
    ["a table caption", "Table 1. Teachers by school"],
  ])("reads past %s to the introduction's first paragraph", (_, line) => {
    const { result, intro } = introOf(
      paged(`[Page 2]\n\n### Introduction\n\n${line}\n\n[Page 3]\n\n${paras("INTRO", 2, 1_200)}\n\n`),
    );

    expect(intro).toContain("INTRO-1");
    expect(intro).not.toContain("INTRO-2");
    expect(result.readParts).toContain("introduction");
  });

  it.each(["3", `${FOOTER} 3`])("does not claim a section that holds only %j", (line) => {
    const { result } = introOf(paged(`[Page 2]\n\n### Introduction\n\n${line}\n\n`));

    expect(result.readParts).toEqual(["abstract", "methods", "results", "discussion", "other"]);
    expect(result.skippedParts).not.toContain("introduction");
  });

  it("sends a section that holds only a caption, but does not claim it was read", () => {
    const { result } = introOf(paged("[Page 2]\n\n### Introduction\n\nTable 1. Teachers by school\n\n"));

    expect(result.text).toContain("Table 1. Teachers by school");
    expect(result.readParts).not.toContain("introduction");
  });

  it("says the methods were skipped when only their captions were sent", () => {
    const captions = Array.from({ length: 12 }, (_, i) => `Table ${i + 1}. ${"Schools by size ".repeat(8).trim()}`).join("\n\n");
    const body =
      part("Abstract", paras("ABSTRACT", 1, 1_000)) +
      part("Methods", `${captions}\n\n${paras("METHODS", 6, 1_500)}`) +
      part("Results", paras("RESULTS", 5, 1_500));
    const result = fitPaperText(body, 10_250);

    expect(result.text).toContain("Table 1. Schools by size");
    expect(result.text).not.toContain("METHODS-1");
    expect(result.readParts).toEqual(["abstract", "results"]);
    expect(result.skippedParts).toContain("methods");
  });

  it("falls back rather than say a card was written from nothing", () => {
    const captions = Array.from({ length: 40 }, (_, i) => `Table ${i + 1}. ${"Scores by school ".repeat(6).trim()}`).join("\n\n");
    const text = part("Results", captions) + part("Discussion", captions) + part("Limitations", captions);
    const result = fitPaperText(text, 9_000);

    expect(result).toEqual(cardText.fitPaperEnds(text, 9_000));
  });

  it("does not claim a literature review cut down to its page footer", () => {
    const literature = `${FOOTER} 7\n\n[Page 8]\n\n8\n\n${paras("LIT", 2, 9_000)}`;
    const body = paged(part("Introduction", paras("INTRO", 1, 1_000), 2)).split("[Page 7]")[0] + part("Literature Review", literature, 7);
    const result = fitPaperText(body, 20_000);

    expect(result.text).toContain("[Literature Review not included]");
    expect(result.readParts).not.toContain("literature");
    expect(result.skippedParts).toEqual(["literature"]);
  });

  it("still takes a short sentence or a line with a number in it for text", () => {
    for (const line of ["We surveyed 3 schools.", "Table 1 shows who took part."]) {
      const { intro } = introOf(paged(part("Introduction", `${line}\n\n${paras("INTRO", 2, 1_200)}`, 2)));

      expect(intro).toContain(line);
      expect(intro).not.toContain("INTRO-1");
    }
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

// The sentence a card carries about what it read. One function builds it, so
// the card view, the model's rule and the source pack cannot name a part
// differently. Imported through the namespace for the same reason as above.
describe("saying which parts a card was written from", () => {
  const note = (readParts: string[], skippedParts: string[] | null) =>
    readPartsModule.partialReadNote({ readParts, skippedParts } as never);

  it("names the parts read and the part skipped, in plain words", () => {
    expect(
      note(["abstract", "introduction", "methods", "results", "discussion"], ["literature"]),
    ).toBe(
      "This card was written from the abstract, introduction, methods, results and discussion. The literature review was skipped.",
    );
  });

  it("joins with commas and a final 'and', and none before it", () => {
    expect(note(["abstract", "results", "discussion"], ["introduction", "methods"])).toBe(
      "This card was written from the abstract, results and discussion. The introduction and methods were skipped.",
    );
  });

  it("joins two parts with 'and' alone", () => {
    expect(note(["introduction", "literature"], ["results"])).toBe(
      "This card was written from the introduction and literature review. The results were skipped.",
    );
  });

  it("says 'was' for one singular part and 'were' for a plural or for several", () => {
    expect(note(["results"], ["discussion"])).toContain("The discussion was skipped.");
    expect(note(["results"], ["methods"])).toContain("The methods were skipped.");
    expect(note(["abstract"], ["limitations"])).toContain("The limitations were skipped.");
    expect(note(["abstract"], ["other"])).toContain("The other sections were skipped.");
  });

  it("calls a part that was only cut short 'remaining'", () => {
    // Results are in both lists: some were read, the rest was cut at a paragraph.
    expect(note(["abstract", "results"], ["literature", "results"])).toBe(
      "This card was written from the abstract and results. The literature review and remaining results were skipped.",
    );
    expect(note(["abstract", "other"], ["other"])).toContain("The remaining sections were skipped.");
    expect(note(["abstract", "discussion"], ["discussion"])).toContain(
      "The remaining discussion was skipped.",
    );
  });

  it("says sections were shortened when nothing was skipped", () => {
    // An ordinary paper loses part of its introduction and methods to fit, and
    // a note that stopped after the first sentence would read as a whole read.
    expect(note(["abstract", "results"], [])).toBe(
      "This card was written from the abstract and results. Some sections were shortened to fit.",
    );
    expect(note(["abstract", "results"], null)).toContain("Some sections were shortened to fit.");
  });
});

describe("the note the chat models get about a card read by section", () => {
  // Packs are budgeted by length, so this line may never be longer than the
  // start-and-end sentence it replaces, whatever was skipped.
  const LIMIT = 127;
  const KINDS = ["abstract", "introduction", "literature", "methods", "results", "discussion", "limitations", "other"];
  const packNote = (readParts: string[], skippedParts: string[]) =>
    readParts.length === 0 ? "" : readPartsModule.partialReadPackNote({ readParts, skippedParts } as never, LIMIT);

  it("names what was not read, as the card does", () => {
    expect(packNote(["abstract", "results"], ["introduction", "methods", "discussion"])).toBe(
      "Read note: this card did not read the paper's introduction, methods and discussion.",
    );
    expect(packNote(["abstract", "discussion"], ["discussion"])).toContain("remaining discussion");
  });

  it("says only that the paper was shortened when nothing was skipped", () => {
    const note = packNote(["abstract", "results"], []);

    expect(note).toMatch(/shortened to fit/);
    expect(note).not.toMatch(/results/);
  });

  it("is never longer than the sentence it replaces, for any combination", () => {
    for (let mask = 1; mask < 1 << KINDS.length; mask++) {
      for (let skipMask = 0; skipMask < 1 << KINDS.length; skipMask++) {
        const note = packNote(
          KINDS.filter((_, i) => mask & (1 << i)),
          KINDS.filter((_, i) => skipMask & (1 << i)),
        );

        expect(note.length).toBeLessThanOrEqual(LIMIT);
      }
    }
  });
});
