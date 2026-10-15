import { describe, expect, it } from "vitest";
import {
  classifySectionCitations,
  countSectionWords,
  segmentSectionText,
} from "@/src/features/research/domain/section-text";

// domain/section-text.ts — a section's text, read without changing it (R5-8).
//
// The editor renders a section by these segments and critique reports on the
// same classification, so the two cannot disagree about whether a citation
// resolved. What has to hold:
//
// - Reading is lossless. Every character is in exactly one segment, so the
//   segments joined back are the text — whatever the student typed, however
//   broken its citations.
// - A citation resolves only to a source this project has. Anything else is
//   kept, as written, and marked unresolved: never dropped, never resolved.
// - Citation markers are not words.

const projectSources = new Set(["src-alpha", "src-beta"]);

function joined(text: string) {
  return segmentSectionText(text, projectSources)
    .map((segment) => (segment.kind === "text" ? segment.text : segment.raw))
    .join("");
}

describe("reading a section's text changes nothing", () => {
  it.each([
    "",
    "Plain prose with no citation at all.",
    "A holds [@src-alpha]. B does not [@gone].",
    "Stray [S2] and [ s3 ] and [@src-beta][@src-beta] back to back.",
    "  Leading spaces, trailing spaces  \n\n\nthree blank lines,\r\nCRLF, and\ttabs.  ",
    "As Smith (2019) argued [@src-alpha], not (Lee, 2020) [@ bad id] [@].",
    "Unicode — naïve café, 東京, emoji 📚 [@src-beta].",
    "[@src-alpha]",
  ])("joins back to exactly the input: %j", (text) => {
    expect(joined(text)).toBe(text);
  });

  it("splits text and citations in the order written", () => {
    expect(segmentSectionText("A [@src-alpha], B [S2] and C [@gone].", projectSources)).toEqual([
      { kind: "text", text: "A " },
      { kind: "citation", raw: "[@src-alpha]", sourceId: "src-alpha" },
      { kind: "text", text: ", B " },
      { kind: "unresolved", raw: "[S2]", marker: "S2" },
      { kind: "text", text: " and C " },
      { kind: "unresolved", raw: "[@gone]", marker: "@gone" },
      { kind: "text", text: "." },
    ]);
  });

  it("resolves a citation only to one of this project's sources", () => {
    const segments = segmentSectionText("[@src-alpha] [@src-gamma]", new Set(["src-alpha"]));

    expect(segments.filter((segment) => segment.kind === "citation")).toEqual([
      { kind: "citation", raw: "[@src-alpha]", sourceId: "src-alpha" },
    ]);
    expect(segments.filter((segment) => segment.kind === "unresolved")).toEqual([
      { kind: "unresolved", raw: "[@src-gamma]", marker: "@src-gamma" },
    ]);
  });

  it("leaves text that only looks like a citation as text", () => {
    expect(segmentSectionText("[@ bad id] and [@] and [S] stay words.", projectSources)).toEqual([
      { kind: "text", text: "[@ bad id] and [@] and [S] stay words." },
    ]);
  });
});

describe("classifying a section's citations", () => {
  it("is the segments, summarised: each citation once, in order of first use", () => {
    expect(
      classifySectionCitations(
        "[@gone] then [S2], [@src-beta], [@src-alpha], [@src-beta] and [@gone] again.",
        projectSources,
      ),
    ).toEqual({ resolved: ["src-beta", "src-alpha"], unresolved: ["@gone", "S2"] });
  });
});

describe("counting a section's words", () => {
  it("counts runs between whitespace, as a word processor does", () => {
    expect(countSectionWords("Screen time harms attention, it seems.")).toBe(6);
    expect(countSectionWords("state-of-the-art isn't two words")).toBe(4);
  });

  it("does not count citation markers", () => {
    expect(countSectionWords("A holds [@src-alpha] and B [S2] [@gone].")).toBe(4);
    expect(countSectionWords("A holds[@src-alpha].")).toBe(2);
  });

  it("does not count a lone dash or bullet", () => {
    expect(countSectionWords("One — two\n- three\n•")).toBe(3);
  });

  it("is zero for nothing written", () => {
    expect(countSectionWords("")).toBe(0);
    expect(countSectionWords("  \n\n\t ")).toBe(0);
  });
});
