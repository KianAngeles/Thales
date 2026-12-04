import { describe, expect, it } from "vitest";
import type { ResearchSourceState } from "@prisma/client";
import { buildProjectReferences } from "@/src/features/research/server/references";

// References list the works the student cites in their own writing, and only
// those (docs/superpowers/specs/2026-12-04-research-chat-workspace-design.md §1).
// Every other project source stays in view in a separate "not cited" list.

const s = (id: string, family: string, year: number, state: ResearchSourceState = "READ") =>
  ({ id, title: "T " + id, authors: [{ given: "A", family }], year, state, metadataVerified: true });

describe("buildProjectReferences", () => {
  it("lists only sources cited in the student's text", () => {
    const r = buildProjectReferences("APA7", [s("a", "Chen", 2023), s("b", "Lind", 2022)],
      [{ studentContent: "Claim [@a]." }]);
    expect(r.entries.map((e) => e.id)).toEqual(["a"]);
    expect(r.uncited.map((u) => u.id)).toEqual(["b"]);
  });

  it("ignores citations that only exist in the AI column", () => {
    // Callers pass studentContent only; a marker in aiContent must never count.
    const sections = [{ studentContent: "No citation.", aiContent: "Drafted [@a]." }];
    const r = buildProjectReferences("APA7", [s("a", "Chen", 2023)], sections);
    expect(r.entries).toEqual([]);
    expect(r.uncited.map((u) => u.id)).toEqual(["a"]);
  });

  it("keeps an EXCLUDED source that is cited, and hides an EXCLUDED one that is not", () => {
    const r = buildProjectReferences("APA7",
      [s("a", "Chen", 2023, "EXCLUDED"), s("b", "Lind", 2022, "EXCLUDED")],
      [{ studentContent: "[@a]" }]);
    expect(r.entries.map((e) => e.id)).toEqual(["a"]);
    expect(r.uncited).toEqual([]);
  });

  it("ignores a marker for a source that is not in the project", () => {
    const r = buildProjectReferences("APA7", [s("a", "Chen", 2023)], [{ studentContent: "[@gone] [@a]" }]);
    expect(r.entries.map((e) => e.id)).toEqual(["a"]);
    expect(r.uncited).toEqual([]);
  });

  it("numbers IEEE entries 1..n by first citation with no gaps", () => {
    const r = buildProjectReferences("IEEE",
      [s("a", "Chen", 2023), s("b", "Lind", 2022), s("c", "Okoye", 2020)],
      [{ studentContent: "[@c] then [@a]." }]);
    expect(r.entries.map((e) => [e.id, e.number, e.citation])).toEqual([["c", 1, "[1]"], ["a", 2, "[2]"]]);
  });

  it("sorts the uncited list alphabetically and gives the short author label", () => {
    const r = buildProjectReferences("APA7",
      [s("z", "Zed", 2020), { ...s("m", "Mori", 2021), authors: [{ given: "A", family: "Mori" }, { given: "B", family: "Silva" }] }],
      [{ studentContent: "" }]);
    expect(r.uncited.map((u) => [u.id, u.authorLabel, u.year])).toEqual([["m", "Mori & Silva", 2021], ["z", "Zed", 2020]]);
  });

  it("gives uncited sources the same issue labels as references", () => {
    const r = buildProjectReferences("APA7",
      [{ id: "x", title: "Untitled draft", authors: [], metadataVerified: false, state: "READ" as const }],
      [{ studentContent: "" }]);
    expect(r.uncited[0]).toMatchObject({ id: "x", year: null });
    expect(r.uncited[0].issues).toEqual(expect.arrayContaining(["Unconfirmed metadata", "No authors", "No year"]));
  });

  it("gives an uncited source with no authors no author label, rather than repeating its title", () => {
    const r = buildProjectReferences("APA7",
      [{ id: "x", title: "Untitled draft", authors: [], year: 2021, metadataVerified: true, state: "READ" as const }],
      [{ studentContent: "" }]);
    expect(r.uncited[0]).toMatchObject({ id: "x", title: "Untitled draft", authorLabel: null, year: 2021 });
  });

  it("puts only cited sources in BibTeX", () => {
    const r = buildProjectReferences("APA7", [s("a", "Chen", 2023), s("b", "Lind", 2022)], [{ studentContent: "[@a]" }]);
    expect(r.bibtex()).toContain("Chen");
    expect(r.bibtex()).not.toContain("Lind");
  });
});
