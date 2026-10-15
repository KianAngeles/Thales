import { describe, expect, it } from "vitest";

// R5-5: citations in a section's text.
//
// A section's text is long-lived and moves between columns — a student may
// copy AI prose into their own text — so a citation stored there must name its
// source outright, not by its position in one generation's pack. `[S2]` means
// "the second source sent this time", and copied out of that context it
// resolves to nothing, or after a regeneration to a different paper.
//
// So, settled 15 October 2026:
//
// - `[Sn]` is the model's selection syntax only. Model prose is validated
//   against the pack (closure and §8 rule 5) and then rewritten to the stable
//   `[@sourceId]` form. `[Sn]` is never stored in a section.
// - The model may only select. A `[@…]` it wrote itself was never selected —
//   it is removed, the way an unresolvable `[Sn]` is.
// - The student's own text is never changed. Its citations are classified —
//   resolved to one of this project's sources, or not — and an unresolved one
//   is flagged for the editor and for critique, not stripped or refused.

import {
  BareCitationError,
  buildSourcePack,
  validateSectionProse,
} from "@/src/features/research/server/citation-validation";
import { classifySectionCitations } from "@/src/features/research/domain/section-text";

// The section's pack: two sources, numbered for this generation.
const pack = buildSourcePack([{ id: "src-alpha" }, { id: "src-beta" }]);

describe("model prose bound for a section", () => {
  it("rewrites each selection to the stable id of the source it resolved to", () => {
    const result = validateSectionProse("A relates to B [S2], as C does [S1].", pack);

    expect(result.value).toBe("A relates to B [@src-beta], as C does [@src-alpha].");
  });

  it("never stores a pack-relative marker", () => {
    const result = validateSectionProse("A [S1] and B [S2].", pack);

    expect(result.value).not.toMatch(/\[S\d+\]/);
  });

  it("removes a selection past the end of the pack", () => {
    const result = validateSectionProse("A relates to B [S1] and E to F [S7].", pack);

    expect(result.value).toBe("A relates to B [@src-alpha] and E to F.");
    expect(result.droppedMarkers).toContain("S7");
  });

  it("removes a stable marker the model wrote itself — it may only select", () => {
    const result = validateSectionProse(
      "A relates to B [@src-alpha] and to G [@another-projects-source].",
      pack,
    );

    expect(result.value).toBe("A relates to B and to G.");
    expect(result.droppedMarkers).toEqual(["@src-alpha", "@another-projects-source"]);
  });

  it("still rejects a named source outright (§8 rule 5)", () => {
    expect(() => validateSectionProse("As Smith (2019) shows, A [S1].", pack)).toThrow(
      BareCitationError,
    );
  });
});

describe("the student's own text", () => {
  const projectSources = new Set(["src-alpha", "src-beta", "src-gamma"]);

  it("resolves a citation to one of this project's sources", () => {
    expect(
      classifySectionCitations("A is contested [@src-gamma].", projectSources),
    ).toEqual({ resolved: ["src-gamma"], unresolved: [] });
  });

  it("flags a citation to a source this project does not have", () => {
    // Hand-typed, deleted since, or another project's: flagged, never shown
    // as resolving to that paper.
    expect(
      classifySectionCitations(
        "A [@src-alpha] and B [@deleted-source].",
        projectSources,
      ),
    ).toEqual({ resolved: ["src-alpha"], unresolved: ["@deleted-source"] });
  });

  it("flags a pack-relative marker, which means nothing in a section", () => {
    expect(
      classifySectionCitations("As pasted from an old draft [S2].", projectSources),
    ).toEqual({ resolved: [], unresolved: ["S2"] });
  });

  it("lists each citation once, in the order it first appears", () => {
    expect(
      classifySectionCitations(
        "[@src-beta] then [@src-alpha], [@src-beta] again, [@nope] twice [@nope].",
        projectSources,
      ),
    ).toEqual({ resolved: ["src-beta", "src-alpha"], unresolved: ["@nope"] });
  });

  it("does not treat a named source in the student's own words as an error", () => {
    // §8 rule 5 governs model output. A student writing "Smith (2019)" is
    // reported by critique, not refused here.
    expect(
      classifySectionCitations("As Smith (2019) argued, A holds.", projectSources),
    ).toEqual({ resolved: [], unresolved: [] });
  });
});
