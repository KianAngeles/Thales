import { DraftAssistMode } from "@prisma/client";
import { expect, it } from "vitest";
import { offeredModes, readInitialAssistMode } from "@/src/features/research/domain/assist-mode";
import { detectDraftRequest } from "@/src/features/research/domain/write-handoff";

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
