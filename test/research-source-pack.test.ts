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
  assembleSourcePack,
  renderPack,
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
