import { DraftAssistMode, ResearchTemplate } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { offeredModes, readInitialAssistMode } from "@/src/features/research/domain/assist-mode";
import { detectDraftRequest, looksLikeDraftRequest } from "@/src/features/research/domain/write-handoff";

const sections = [
  { id: "intro", title: "Introduction" },
  { id: "review", title: "Literature Review" },
  { id: "review-context", title: "Literature Review Context" },
  { id: "custom", title: "The Classroom Evidence" },
];

it.each([
  ["write my introduction", "section", "intro"],
  ["write the literature review for me", "section", "review"],
  ["Could you please draft the Literature Review Context?", "section", "review-context"],
  ["please draft the classroom evidence", "section", "custom"],
  ["write my methodology", "section", null],
  ["draft the whole paper", "whole-paper", null],
  ["finish my essay", "whole-paper", null],
  ["Can you write a research paper for me?", "whole-paper", null],
  ["how do I structure a literature review?", "none", null],
  ["what belongs in my introduction?", "none", null],
  ["can you explain how to write my discussion?", "none", null],
  ["write a plan for my introduction", "none", null],
  ["draft an essay outline", "none", null],
  ["write my introduction outline", "none", null],
  ["write my introduction section outline", "none", null],
  ["write examples of literature reviews", "none", null],
  ["I don't want you to write my paper", "none", null],
] as const)("classifies %j as %s", (phrase, kind, sectionId) => {
  const result = detectDraftRequest(phrase, sections);
  expect(result.kind).toBe(kind);
  expect(result.kind === "section" ? result.section?.id ?? null : null).toBe(sectionId);
});

it.each([
  ["write my introduction for me", "Introduction"],
  ["draft the full literature review", "Literature Review"],
  ["can you write my conclusions?", "Conclusion"],
  ["write the abstract for this unpublished topic", "Abstract"],
  ["write the results for me", "Results"],
  ["write section two", undefined],
])("uses only a known section name for %j when it is missing", (phrase, missingTitle) => {
  expect(detectDraftRequest(phrase)).toEqual({
    kind: "section", section: null, ...(missingTitle ? { missingTitle } : {}),
  });
});

it("uses the saved Results section for the singular spelling too", () => {
  const section = { id: "results", title: "Results" };
  expect(detectDraftRequest("write my result for me", [section])).toEqual({ kind: "section", section });
});

it("only preselects an available enum for the open section", () => {
  const offered = offeredModes({ preference: "up_to_structure", hasAssignedSources: true });
  const available = { offered };
  expect(readInitialAssistMode(DraftAssistMode.STRUCTURE, "intro", "intro", available)).toBe(DraftAssistMode.STRUCTURE);
  expect(readInitialAssistMode(DraftAssistMode.COACH, undefined, "intro", available)).toBe(DraftAssistMode.COACH);
  expect(readInitialAssistMode(DraftAssistMode.STRUCTURE, "foreign-id", "intro", available)).toBeUndefined();
  expect(readInitialAssistMode(DraftAssistMode.STRUCTURE, ["intro", "other"], "intro", available)).toBeUndefined();
  expect(readInitialAssistMode("student text", "intro", "intro", available)).toBeUndefined();
  expect(readInitialAssistMode(DraftAssistMode.DRAFT, "intro", "intro", available)).toBeUndefined();
});

describe("part requests", () => {
  const chapter = (id: string, title: string, slot: string) => ({ id, title, parentId: null, slot });
  const part = (id: string, title: string, parentId: string, slot: string) => ({ id, title, parentId, slot });
  const fiveChapter = [
    chapter("c1", "Chapter 1", "introduction"),
    part("p-bg", "Background of the Study", "c1", "background"),
    part("p-sp", "Statement of the Problem", "c1", "problem-statement"),
    part("p-sig", "Significance of the Study", "c1", "significance"),
    chapter("c2", "Review of Related Literature", "rrl"),
    part("p-syn-a", "Synthesis", "c2", "synthesis"),
    part("p-syn-b", "Synthesis", "c2", "synthesis-2"),
  ];
  const ids = (list?: readonly { id: string }[]) => list?.map((entry) => entry.id);

  it.each([
    "make the significance of the study",
    "create my statement of the problem",
    "make the significance",
  ])("finds the part for %j", (phrase) => {
    const result = detectDraftRequest(phrase, fiveChapter, ResearchTemplate.FIVE_CHAPTER);
    const expected = phrase.includes("problem") ? "p-sp" : "p-sig";
    expect(result).toMatchObject({ kind: "section", section: { id: expected } });
  });

  it("names the template part a project does not have yet", () => {
    const without = fiveChapter.filter((entry) => entry.id !== "p-sig");
    expect(detectDraftRequest("make the significance", without, ResearchTemplate.FIVE_CHAPTER)).toEqual({
      kind: "section",
      section: null,
      missingPart: { slot: "significance", title: "Significance of the Study", chapterSlot: "introduction" },
    });
  });

  it("offers every part that shares the title", () => {
    const result = detectDraftRequest("write the synthesis", fiveChapter, ResearchTemplate.FIVE_CHAPTER);
    expect(result.kind === "section" && ids(result.candidates)).toEqual(["p-syn-a", "p-syn-b"]);
  });

  it("offers a chapter's parts when the target is the chapter", () => {
    const imrad = [
      chapter("i", "Introduction", "introduction"),
      part("i1", "Background", "i", "background"),
      part("i2", "Problem and Aim", "i", "problem-and-aim"),
    ];
    const result = detectDraftRequest("write my introduction", imrad, ResearchTemplate.IMRAD);
    expect(result).toMatchObject({ kind: "section", section: null });
    expect(result.kind === "section" && ids(result.candidates)).toEqual(["i1", "i2"]);
  });

  it.each([
    "how do I make the significance of the study?",
    "make a list of papers on sleep",
    "write the significance of the study outline",
  ])("never treats %j as a section request", (phrase) => {
    expect(detectDraftRequest(phrase, fiveChapter, ResearchTemplate.FIVE_CHAPTER)).toEqual({ kind: "none" });
  });

  it("still sees the whole paper", () => {
    expect(detectDraftRequest("write my whole paper", fiveChapter, ResearchTemplate.FIVE_CHAPTER)).toEqual({ kind: "whole-paper" });
  });
});

describe("looksLikeDraftRequest", () => {
  it.each([
    ["make the significance of the study", true],
    ["  Could you please   write my introduction", true],
    ["write chapter 2", true],
    ["what does a good research question look like?", false],
    ["find papers on sleep", false],
    ["", false],
  ])("%j → %s", (message, expected) => {
    expect(looksLikeDraftRequest(message)).toBe(expected);
  });

  it("is true for every message detectDraftRequest sees as a request", () => {
    for (const message of ["write my whole paper", "make the significance of the study", "write the significance of the study outline", "draft section 3"]) {
      expect(looksLikeDraftRequest(message)).toBe(true);
    }
    for (const message of ["how do I write?", "tell me about sampling"]) {
      expect(looksLikeDraftRequest(message)).toBe(false);
      expect(detectDraftRequest(message, [], ResearchTemplate.FIVE_CHAPTER)).toEqual({ kind: "none" });
    }
  });
});
