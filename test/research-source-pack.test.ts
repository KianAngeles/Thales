import { beforeEach, describe, expect, it, vi } from "vitest";
import { ResearchSourceAccess, ResearchSourceState } from "@prisma/client";

// Pack assembly: the tier filter, the exclusion list, ownership, and the
// budget.
//
// §6's security note is the one to hold: "Pack assembly loads sources in one
// owner-scoped query; the pack is built from that result and never from ids
// supplied by the client." A client that could name the pack could name a
// stranger's source into someone else's synthesis.

const mocks = vi.hoisted(() => ({ findMany: vi.fn() }));

vi.mock("@/src/lib/db/client", () => ({
  prisma: { researchSource: { findMany: mocks.findMany } },
}));

import {
  assembleSectionPack,
  assembleSourcePack,
  renderPack,
  restrictPack,
} from "@/src/features/research/server/source-pack";
import { MAX_SYNTHESIS_SOURCES } from "@/src/features/research/domain/limits";

const card = {
  objective: "Whether workload predicts burnout.",
  method: {
    design: "Survey",
    sample: "412 teachers",
    instrument: "MBI",
    setting: "Region IV-A",
    yearOfData: "2019",
  },
  findings: [{ claim: "Workload correlated with exhaustion.", pageRef: "p. 12" }],
  limitations: ["Single region."],
  relevanceToQuestion: "Measures the outcome.",
};

function source(overrides: Record<string, unknown> = {}) {
  return {
    id: "s1",
    title: "Teacher workload",
    authors: [],
    year: 2019,
    publication: "PJE",
    access: ResearchSourceAccess.FULL_TEXT,
    state: ResearchSourceState.READ,
    sourceCard: card,
    position: 0,
    ...overrides,
  };
}

beforeEach(() => {
  mocks.findMany.mockReset();
  mocks.findMany.mockResolvedValue([]);
});

describe("ownership", () => {
  it("loads sources filtered on userId directly", async () => {
    await assembleSourcePack("user-1", "p1");

    const { where } = mocks.findMany.mock.calls[0][0];

    expect(where).toEqual({ projectId: "p1", userId: "user-1" });
  });

  it("never reaches ownership through the project relation", async () => {
    // R3 is the first phase reaching records through a project, and the
    // nested case is the one that gets missed.
    await assembleSourcePack("user-1", "p1");

    expect(mocks.findMany.mock.calls[0][0].where).not.toHaveProperty("project");
  });

  it("builds the pack from the query result, never from an argument", async () => {
    // The function takes a user and a project and nothing else — there is no
    // parameter through which a client could name what goes in the pack.
    expect(assembleSourcePack.length).toBe(2);
  });
});

describe("the tier filter", () => {
  it("packs a full-text read source that has a card", async () => {
    mocks.findMany.mockResolvedValue([source()]);

    const result = await assembleSourcePack("user-1", "p1");

    expect(result.packed).toHaveLength(1);
    expect(result.excluded).toEqual([]);
  });

  it("excludes an abstract-only source and names why", async () => {
    mocks.findMany.mockResolvedValue([
      source({ access: ResearchSourceAccess.ABSTRACT_ONLY }),
    ]);

    const result = await assembleSourcePack("user-1", "p1");

    expect(result.packed).toHaveLength(0);
    expect(result.excluded[0].reason).toMatch(/abstract/i);
  });

  it("excludes an unread source, a carded one included", async () => {
    mocks.findMany.mockResolvedValue([
      source({ state: ResearchSourceState.TO_READ }),
    ]);

    expect((await assembleSourcePack("user-1", "p1")).packed).toHaveLength(0);
  });

  it("excludes a source with no card, naming it rather than skipping it", async () => {
    // §5: "That source is excluded from the pack and named in a 'not
    // included' list under the result. Never silently skipped."
    mocks.findMany.mockResolvedValue([source({ sourceCard: null })]);

    const result = await assembleSourcePack("user-1", "p1");

    expect(result.excluded[0].title).toBe("Teacher workload");
    expect(result.excluded[0].reason).toMatch(/no source card/i);
  });
});

describe("numbering", () => {
  it("numbers from one, in the project's own order", async () => {
    mocks.findMany.mockResolvedValue([
      source({ id: "a", position: 0 }),
      source({ id: "b", position: 1 }),
    ]);

    const result = await assembleSourcePack("user-1", "p1");

    expect(result.packed.map((entry) => entry.index)).toEqual([1, 2]);
    expect(result.pack.byIndex.get(1)).toBe("a");
    expect(result.pack.byIndex.get(2)).toBe("b");
  });

  it("allows exactly the ids it numbered", async () => {
    mocks.findMany.mockResolvedValue([
      source({ id: "a" }),
      source({ id: "b", access: ResearchSourceAccess.METADATA_ONLY }),
    ]);

    const result = await assembleSourcePack("user-1", "p1");

    // b never entered the pack, so a claim citing it is out of scope — the
    // §8 rule 3 case, closed here rather than in the validator.
    expect(result.pack.allowed).toEqual(new Set(["a"]));
  });

  it("records the ids it sent, which is what staleness compares against", async () => {
    mocks.findMany.mockResolvedValue([source({ id: "a" }), source({ id: "b" })]);

    expect((await assembleSourcePack("user-1", "p1")).sourceIds).toEqual([
      "a",
      "b",
    ]);
  });

  it("renders each source under its own [Sn] delimiter", async () => {
    mocks.findMany.mockResolvedValue([source({ id: "a" }), source({ id: "b" })]);

    const result = await assembleSourcePack("user-1", "p1");
    const rendered = renderPack(result.packed);

    expect(rendered).toContain("=== [S1] ===");
    expect(rendered).toContain("=== [S2] ===");
    // The author line is the chat's alone.
    expect(rendered).not.toContain("Authors:");
    expect(renderPack(result.packed, { numberFindings: true })).not.toContain("Authors:");
  });
});

describe("the cap", () => {
  it("packs at most the synthesis limit", async () => {
    mocks.findMany.mockResolvedValue(
      Array.from({ length: MAX_SYNTHESIS_SOURCES + 3 }, (_, index) =>
        source({ id: `s${index}`, position: index }),
      ),
    );

    const result = await assembleSourcePack("user-1", "p1");

    expect(result.packed).toHaveLength(MAX_SYNTHESIS_SOURCES);
  });

  it("names the overflow rather than dropping it off the end of a prompt", async () => {
    mocks.findMany.mockResolvedValue(
      Array.from({ length: MAX_SYNTHESIS_SOURCES + 2 }, (_, index) =>
        source({ id: `s${index}`, position: index }),
      ),
    );

    const result = await assembleSourcePack("user-1", "p1");

    expect(result.excluded).toHaveLength(2);
    expect(result.excluded[0].reason).toContain(String(MAX_SYNTHESIS_SOURCES));
  });
});

describe("the matrix comes back with it", () => {
  it("carries every row, qualifying or not", async () => {
    mocks.findMany.mockResolvedValue([
      source({ id: "a" }),
      source({ id: "b", access: ResearchSourceAccess.METADATA_ONLY }),
    ]);

    const result = await assembleSourcePack("user-1", "p1");

    // One owner-scoped query serves both the pack and the grid beside it.
    expect(result.rows).toHaveLength(2);
    expect(result.rows.map((row) => row.qualifies)).toEqual([true, false]);
  });
});

// #108: "Write/Regenerate this brief" grounds only on the section's assigned
// sources, and R5-4's section drafts reuse this builder rather than a second one.
describe("assembleSectionPack — #108", () => {
  it("loads only the sources assigned to that section, owner-scoped on both rows", async () => {
    await assembleSectionPack("user-1", "p1", "sec-1");

    const { where } = mocks.findMany.mock.calls[0][0];

    expect(where).toEqual({
      projectId: "p1",
      userId: "user-1",
      // A chapter's pack is its parts' sources (piece 2a); for a part the OR
      // matches the part alone.
      sections: { some: { projectId: "p1", userId: "user-1", OR: [{ id: "sec-1" }, { parentId: "sec-1" }] } },
    });
  });

  it("takes a section, never a list of source ids", () => {
    // The same property `assembleSourcePack` has: nothing a client sends can
    // name a source into the pack. The section's assignment is read here.
    expect(assembleSectionPack.length).toBe(3);
  });

  it("numbers the section's sources from [S1]", async () => {
    mocks.findMany.mockResolvedValue([
      source({ id: "s4", position: 3 }),
      source({ id: "s9", position: 8 }),
    ]);

    const result = await assembleSectionPack("user-1", "p1", "sec-1");

    expect(result.packed.map((entry) => [entry.index, entry.id])).toEqual([
      [1, "s4"],
      [2, "s9"],
    ]);
    expect(result.pack.byIndex.get(1)).toBe("s4");
    expect(result.sourceIds).toEqual(["s4", "s9"]);
  });

  it("names an assigned source that cannot enter the pack", async () => {
    mocks.findMany.mockResolvedValue([
      source({ id: "s1" }),
      source({ id: "s2", title: "Unread", state: ResearchSourceState.TO_READ }),
    ]);

    const result = await assembleSectionPack("user-1", "p1", "sec-1");

    expect(result.packed.map((entry) => entry.id)).toEqual(["s1"]);
    expect(result.excluded.map((entry) => entry.id)).toEqual(["s2"]);
    expect(result.assignedCount).toBe(2);
  });

  it("is empty, not an error, for a section with nothing assigned", async () => {
    const result = await assembleSectionPack("user-1", "p1", "sec-1");

    expect(result.packed).toEqual([]);
    expect(result.assignedCount).toBe(0);
  });
});

describe("assembleSectionPack for a chapter (piece 2a)", () => {
  it("reads the sources assigned to the section or to any of its parts", async () => {
    await assembleSectionPack("user-1", "p1", "chap-1");

    const { where } = mocks.findMany.mock.calls[0][0];

    expect(where.sections.some.OR).toEqual([{ id: "chap-1" }, { parentId: "chap-1" }]);
    expect(where.sections.some).toMatchObject({ projectId: "p1", userId: "user-1" });
  });
});

describe("numbered findings for the chat", () => {
  const twoFindings = {
    ...card,
    findings: [
      { claim: "First.", pageRef: "p. 1", id: "f1" },
      { claim: "Second.", pageRef: "", id: "" },
      { claim: "Third.", pageRef: "p. 3", id: "f3" },
    ],
  };

  it("keeps other callers' output byte-identical", async () => {
    mocks.findMany.mockResolvedValue([source({ id: "a", sourceCard: twoFindings })]);
    const result = await assembleSourcePack("user-1", "p1");
    const rendered = renderPack(result.packed);
    expect(rendered).toContain("Findings:\n- First. (p. 1)\n- Second.\n- Third. (p. 3)");
    expect(rendered).not.toContain("[S1.1]");
  });

  it("starts each finding line with the label to cite, an empty id keeping its number", async () => {
    mocks.findMany.mockResolvedValue([source({ id: "a", sourceCard: twoFindings })]);
    const result = await assembleSourcePack("user-1", "p1");
    expect(result.packed[0].findingIds).toEqual(["f1", "", "f3"]);
    const rendered = renderPack(result.packed, { numberFindings: true });
    expect(rendered).toContain("Findings:\n[S1.1] First. (p. 1)\n[S1.2] Second.\n[S1.3] Third. (p. 3)");
  });

  it("drops the ids of findings the budget trimmed away", async () => {
    const many = {
      ...card,
      findings: Array.from({ length: 400 }, (_, i) => ({ claim: `Finding number ${i} ${"x".repeat(60)}`, pageRef: "", id: `f${i}` })),
    };
    mocks.findMany.mockResolvedValue([source({ id: "a", sourceCard: many }), source({ id: "b", sourceCard: many }), source({ id: "c", sourceCard: many })]);
    const result = await assembleSourcePack("user-1", "p1");
    const rendered = renderPack(result.packed, { numberFindings: true });
    for (const entry of result.packed) {
      const lines = entry.text.split("\n").filter((line) => line.startsWith("- "));
      expect(entry.findingIds!.length).toBe(lines.length);
      expect(entry.findingIds!.length).toBeLessThan(400);
      expect(entry.findingIds![0]).toBe("f0");
    }
    expect(rendered).toContain("\n[S1.1] ");
    expect(rendered).toContain("\n[S3.1] ");
  });

  it("uses the number a paper has in the papers sent, not in the whole project", async () => {
    mocks.findMany.mockResolvedValue([source({ id: "a" }), source({ id: "b", sourceCard: twoFindings })]);
    const result = restrictPack(await assembleSourcePack("user-1", "p1"), ["b"]);
    const rendered = renderPack(result.packed, { numberFindings: true });
    expect(rendered).toContain("=== [S1] ===");
    expect(rendered).toContain("\n[S1.3] Third. (p. 3)");
    expect(rendered).not.toContain("[S2");
  });
});

describe("multi-line claims cannot shift finding numbers", () => {
  const tricky = {
    ...card,
    findings: [
      { claim: "A\n- B", pageRef: "", id: "f1" },
      { claim: "C\nD", pageRef: "p. 2", id: "f2" },
      { claim: "E", pageRef: "", id: "f3" },
    ],
  };

  it("numbers by finding, so [S1.3] is still the third finding and its id", async () => {
    mocks.findMany.mockResolvedValue([source({ id: "a", sourceCard: tricky })]);
    const result = await assembleSourcePack("user-1", "p1");
    expect(result.packed[0].findingIds).toEqual(["f1", "f2", "f3"]);
    const rendered = renderPack(result.packed, { numberFindings: true });
    expect(rendered).toContain("Findings:\n[S1.1] A\n- B\n[S1.2] C\nD (p. 2)\n[S1.3] E");
    expect(rendered).not.toContain("[S1.4]");
  });

  it("leaves the default output byte-identical for them", async () => {
    mocks.findMany.mockResolvedValue([source({ id: "a", sourceCard: tricky })]);
    const result = await assembleSourcePack("user-1", "p1");
    expect(renderPack(result.packed)).toContain("Findings:\n- A\n- B\n- C\nD (p. 2)\n- E");
  });
});

describe("restricting the pack", () => {
  const three = () => [
    source({ id: "a", position: 0, title: "Alpha" }),
    source({ id: "b", position: 1, title: "Beta" }),
    source({ id: "c", position: 2, title: "Gamma" }),
  ];

  it("keeps each chosen card byte for byte and renumbers in the given order", async () => {
    mocks.findMany.mockResolvedValue(three());

    const all = await assembleSourcePack("user-1", "p1");
    const subset = await assembleSourcePack("user-1", "p1", { onlyIds: ["c", "a"] });

    expect(subset.packed.map((entry) => [entry.id, entry.index])).toEqual([
      ["c", 1],
      ["a", 2],
    ]);
    expect(subset.packed[0].text).toBe(all.packed[2].text);
    expect(subset.packed[0].findingStarts).toEqual(all.packed[2].findingStarts);
    expect(subset.sourceIds).toEqual(["c", "a"]);
    expect(subset.pack.byIndex.get(1)).toBe("c");
    expect(subset.pack.byIndex.has(3)).toBe(false);
    expect(subset.excluded).toEqual(all.excluded);
  });

  it("is unchanged without options and ignores unknown ids", async () => {
    mocks.findMany.mockResolvedValue(three());

    expect((await assembleSourcePack("user-1", "p1")).packed).toHaveLength(3);
    expect(
      (await assembleSourcePack("user-1", "p1", { onlyIds: ["zzz", "b"] })).sourceIds,
    ).toEqual(["b"]);
  });
});

describe("the read note", () => {
  // The old note said the middle, usually the results, was not read. For a
  // card built by section that is false, and a model told so would hedge about
  // results it had.
  const OLD_NOTE =
    "Read note: this card was built from the start and end of the paper only; its middle section, usually the results, was not read.";

  async function noteFor(overrides: Record<string, unknown>) {
    mocks.findMany.mockResolvedValue([source({ id: "a", cardPartialRead: true, ...overrides })]);
    const result = await assembleSourcePack("user-1", "p1");

    return result.packed[0].text.split("\n").find((line) => line.startsWith("Read note")) ?? null;
  }

  it("says which parts were skipped for a card read by section", async () => {
    const note = await noteFor({
      sourceCard: {
        ...card,
        readParts: ["abstract", "introduction", "methods", "results", "discussion"],
        skippedParts: ["literature"],
      },
    });

    expect(note).toContain("literature review");
    expect(note).not.toContain("start and end");
    expect(note).not.toContain("usually the results");
    // Packs are budgeted by length; the note is never longer than it was.
    expect(note!.length).toBeLessThanOrEqual(OLD_NOTE.length);
  });

  it("keeps today's sentence for a card with no parts stored", async () => {
    expect(await noteFor({ sourceCard: card })).toBe(OLD_NOTE);
  });

  it("has no note for a card that was read whole", async () => {
    expect(
      await noteFor({
        cardPartialRead: false,
        sourceCard: { ...card, readParts: ["abstract"], skippedParts: [] },
      }),
    ).toBeNull();
  });
});
