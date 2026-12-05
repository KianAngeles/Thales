import { expect, it } from "vitest";
import type { ResearchSourceState } from "@prisma/client";
import { buildProjectReferences } from "@/src/features/research/server/references";
import { buildProjectMarkdown } from "@/src/features/research/server/export";

// The paper export prints the References it is given, so the cited-only rule
// in buildProjectReferences reaches the downloaded file unchanged.

const s = (id: string, family: string, year: number, state: ResearchSourceState = "READ") =>
  ({ id, title: "T " + id, authors: [{ given: "A", family }], year, state, metadataVerified: true });
const project = { title: "P", citationStyle: "APA7" as const, researchQuestion: null };

it("exports only cited sources under References", () => {
  const { entries } = buildProjectReferences("APA7", [s("a", "Chen", 2023), s("b", "Lind", 2022)], [{ studentContent: "[@a]" }]);
  const md = buildProjectMarkdown({ project, sections: [{ id: "c", parentId: null, order: 0, title: "Intro", studentContent: "" }, { id: "x", parentId: "c", order: 1, title: "Chapter opening", studentContent: "[@a]" }], references: entries });
  expect(md).toContain("## References (APA7)");
  expect(md).toContain("Chen");
  expect(md).not.toContain("Lind");
});

it("has no References heading when nothing is cited", () => {
  const { entries } = buildProjectReferences("APA7", [s("a", "Chen", 2023)], [{ studentContent: "" }]);
  const md = buildProjectMarkdown({ project, sections: [{ id: "c", parentId: null, order: 0, title: "Intro", studentContent: "" }], references: entries });
  expect(md).not.toContain("## References");
});
