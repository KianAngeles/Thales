import { describe, expect, it } from "vitest";
import { ResearchNoteKind, ResearchSourceState } from "@prisma/client";
import {
  manualSourceSchema,
  noteSchema,
  triageSchema,
} from "@/src/features/research/domain/schemas";
import {
  MAX_SOURCES_PER_PROJECT,
  MAX_SYNTHESIS_SOURCES,
  NOTE_CONTENT_MAX_LENGTH,
  SOURCE_TITLE_MAX_LENGTH,
} from "@/src/features/research/domain/limits";

// The boundaries the source and note forms hand to a Server Action, which is
// reachable by direct POST. The form is a convenience; none of this trusts it.

describe("the source cap", () => {
  it("is 50 stored and 25 in synthesis scope", () => {
    // Decision D5. 25 is a consequence of the 80 kB grounding ceiling at
    // ~1.5-2 kB per cached card, not a product limit — see architecture.md §3.
    expect(MAX_SOURCES_PER_PROJECT).toBe(50);
    expect(MAX_SYNTHESIS_SOURCES).toBe(25);
  });

  it("keeps synthesis scope below what a project may store", () => {
    // If these ever met, "choose which sources are in scope" would stop
    // meaning anything and the ceiling would be silently exceeded instead.
    expect(MAX_SYNTHESIS_SOURCES).toBeLessThan(MAX_SOURCES_PER_PROJECT);
  });
});

describe("manual source entry", () => {
  const entry = {
    title: "Teacher workload and burnout",
    authors: [{ family: "Reyes", given: "A." }],
    year: "2019",
    publication: "Philippine Journal of Education",
    doi: "10.1234/pje.2019.5",
    url: "https://example.org/paper",
    publisher: "",
    volume: "12",
    issue: "3",
    pages: "44-61",
  };

  it("accepts a full entry", () => {
    expect(manualSourceSchema.safeParse(entry).success).toBe(true);
  });

  it("stores a typed DOI normalised, so the same-paper checks match it", () => {
    for (const typed of ["https://doi.org/10.1234/PJE.2019.5", "doi: 10.1234/PJE.2019.5", "  10.1234/Pje.2019.5 ", "https://dx.doi.org/10.1234%2FPJE.2019.5"]) {
      expect(manualSourceSchema.parse({ title: "A paper", doi: typed }).doi).toBe("10.1234/pje.2019.5");
    }
  });

  it("keeps text that isn't a DOI as typed", () => {
    expect(manualSourceSchema.parse({ title: "A paper", doi: "ISBN 978-0-00" }).doi).toBe("ISBN 978-0-00");
    expect(manualSourceSchema.parse({ title: "A paper" }).doi).toBe("");
  });

  it("requires a title and nothing else", () => {
    // A book someone read but cannot fully cite yet is still a source. The
    // reference list renders it as unconfirmed rather than refusing it.
    const parsed = manualSourceSchema.safeParse({ title: "A book" });

    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.authors).toEqual([]);
  });

  it("rejects an empty title", () => {
    expect(manualSourceSchema.safeParse({ title: "   " }).success).toBe(false);
  });

  it("caps the title", () => {
    expect(
      manualSourceSchema.safeParse({
        title: "x".repeat(SOURCE_TITLE_MAX_LENGTH + 1),
      }).success,
    ).toBe(false);
  });

  it("reads a year as a number and refuses a non-year", () => {
    expect(manualSourceSchema.safeParse(entry).success).toBe(true);
    expect(
      manualSourceSchema.safeParse({ ...entry, year: "not a year" }).success,
    ).toBe(false);
  });

  it("allows a source with no year at all", () => {
    // "n.d." is a real citation. A missing year is information, not an error.
    const parsed = manualSourceSchema.safeParse({ ...entry, year: "" });

    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.year).toBeNull();
  });

  it("drops an author entry with no family name", () => {
    const parsed = manualSourceSchema.safeParse({
      ...entry,
      authors: [{ family: "Reyes", given: "A." }, { given: "B." }],
    });

    expect(parsed.success && parsed.data.authors).toHaveLength(1);
  });
});

describe("access is never something a client can send", () => {
  it("is not accepted on a manual source", () => {
    // §2 rule 4: the tier is derived from what is actually stored, in
    // access-tier.ts. A student cannot promote a source by asserting they
    // read it, and the schema is the first place that has to be true.
    const parsed = manualSourceSchema.safeParse({
      title: "A book",
      access: "FULL_TEXT",
    });

    expect(parsed.success).toBe(true);
    expect(parsed.success && "access" in parsed.data).toBe(false);
  });

  it("is not accepted on a triage change either", () => {
    const parsed = triageSchema.safeParse({
      sourceId: "s1",
      state: ResearchSourceState.READ,
      access: "FULL_TEXT",
    });

    expect(parsed.success).toBe(true);
    expect(parsed.success && "access" in parsed.data).toBe(false);
  });
});

describe("triage", () => {
  it("accepts a state change with no rating", () => {
    expect(
      triageSchema.safeParse({ sourceId: "s1", state: ResearchSourceState.READING })
        .success,
    ).toBe(true);
  });

  it("takes a relevance rating of 0 to 3", () => {
    for (const relevance of ["0", "1", "2", "3"]) {
      expect(
        triageSchema.safeParse({
          sourceId: "s1",
          state: ResearchSourceState.READ,
          relevance,
        }).success,
      ).toBe(true);
    }
  });

  it("refuses a rating outside the scale", () => {
    for (const relevance of ["-1", "4", "99"]) {
      expect(
        triageSchema.safeParse({
          sourceId: "s1",
          state: ResearchSourceState.READ,
          relevance,
        }).success,
      ).toBe(false);
    }
  });

  it("requires a reason to exclude a source", () => {
    // Advisors ask why a paper is not in the review. The answer should be
    // recorded rather than remembered.
    expect(
      triageSchema.safeParse({
        sourceId: "s1",
        state: ResearchSourceState.EXCLUDED,
      }).success,
    ).toBe(false);

    expect(
      triageSchema.safeParse({
        sourceId: "s1",
        state: ResearchSourceState.EXCLUDED,
        exclusionReason: "Population is primary school, not secondary.",
      }).success,
    ).toBe(true);
  });

  it("does not demand a reason for any other state", () => {
    expect(
      triageSchema.safeParse({ sourceId: "s1", state: ResearchSourceState.READ })
        .success,
    ).toBe(true);
  });
});

describe("notes", () => {
  it("accepts an idea with no source behind it", () => {
    const parsed = noteSchema.safeParse({
      kind: ResearchNoteKind.IDEA,
      content: "The gap is that nobody has looked at Region IV-A.",
    });

    expect(parsed.success).toBe(true);
  });

  it("refuses a QUOTE with no source", () => {
    // A quote without a source is not a quote — it is an unattributed
    // sentence sitting in a student's notes waiting to become plagiarism.
    expect(
      noteSchema.safeParse({
        kind: ResearchNoteKind.QUOTE,
        content: "Workload predicted exhaustion.",
      }).success,
    ).toBe(false);
  });

  it("accepts a QUOTE that carries one", () => {
    expect(
      noteSchema.safeParse({
        kind: ResearchNoteKind.QUOTE,
        content: "Workload predicted exhaustion.",
        sourceId: "s1",
        pageRef: "p. 12",
      }).success,
    ).toBe(true);
  });

  it("refuses empty content", () => {
    expect(
      noteSchema.safeParse({ kind: ResearchNoteKind.IDEA, content: "  " })
        .success,
    ).toBe(false);
  });

  it("caps the content", () => {
    expect(
      noteSchema.safeParse({
        kind: ResearchNoteKind.IDEA,
        content: "x".repeat(NOTE_CONTENT_MAX_LENGTH + 1),
      }).success,
    ).toBe(false);
  });

  it("keeps a page reference as free text", () => {
    const parsed = noteSchema.safeParse({
      kind: ResearchNoteKind.PARAPHRASE,
      content: "They found an effect.",
      sourceId: "s1",
      pageRef: "§3.2",
    });

    expect(parsed.success && parsed.data.pageRef).toBe("§3.2");
  });
});
