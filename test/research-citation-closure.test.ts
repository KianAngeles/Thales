import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  BareCitationError,
  buildSourcePack,
  validateClaim,
  validateClaims,
  validateProse,
  type SourcePack,
} from "@/src/features/research/server/citation-validation";

// The six rules in grounding-and-citations.md §8, one test each, plus the
// fixture that proves the whole thing on a real response shape.
//
// §1 is the rule this file exists to enforce: **a model may never emit a
// citation, only select one.** Prompt instructions are necessary and
// insufficient — a model asked for references produces plausible ones, and the
// failure is invisible to a student who is by definition not yet an expert in
// the literature. So this is a code control, and these tests are what make it
// one rather than an assertion.

/** Three sources in the pack; `s-elsewhere` exists but was not sent. */
const pack: SourcePack = {
  byIndex: new Map([
    [1, "s-one"],
    [2, "s-two"],
    [3, "s-three"],
  ]),
  allowed: new Set(["s-one", "s-two", "s-three"]),
};

describe("rule 1 — markers are parsed out of prose and claims", () => {
  it("finds every marker in a sentence", () => {
    const result = validateProse("Both agree [S1], though not on scale [S3].", pack);

    expect(result.value).toContain("[S1]");
    expect(result.value).toContain("[S3]");
    expect(result.droppedMarkers).toEqual([]);
  });

  it("reads the ids off a claim object rather than only its text", () => {
    const result = validateClaim(
      { text: "Workload predicts exhaustion [S1].", sourceIds: ["S1"] },
      pack,
    );

    expect(result.value.sourceIds).toEqual(["s-one"]);
  });
});

describe("rule 2 — an unresolved marker is removed from the text", () => {
  it("strips a marker pointing past the end of the pack", () => {
    // The pack has three entries; [S9] resolves to nothing.
    const result = validateProse("Load predicts exhaustion [S1] [S9].", pack);

    expect(result.value).not.toContain("[S9]");
    expect(result.value).toContain("[S1]");
    expect(result.droppedMarkers).toEqual(["S9"]);
  });

  it("leaves no double spaces where a marker was removed", () => {
    // A stripped marker must not be visible as a gap: the student should read
    // a sentence, not the scar of one.
    const result = validateProse("Load predicts exhaustion [S9] regularly.", pack);

    expect(result.value).not.toMatch(/\s{2,}/);
    expect(result.value).not.toMatch(/\s+\./);
  });
});

describe("rule 3 — a resolved id outside the pack is rejected", () => {
  it("drops a source that exists but was not sent", () => {
    // The subtlest failure mode and the one that most looks correct: the model
    // naming a real source from elsewhere in the project.
    const narrow: SourcePack = {
      byIndex: new Map([
        [1, "s-one"],
        [2, "s-elsewhere"],
      ]),
      allowed: new Set(["s-one"]),
    };

    const result = validateClaim(
      { text: "Both report the same effect [S1] [S2].", sourceIds: ["S1", "S2"] },
      narrow,
    );

    expect(result.value.sourceIds).toEqual(["s-one"]);
    expect(result.outOfScopeIds).toEqual(["s-elsewhere"]);
    expect(result.value.text).not.toContain("[S2]");
  });
});

describe("rule 4 — a claim with no valid source is demoted", () => {
  it("becomes an interpretation rather than a finding", () => {
    const result = validateClaim(
      { text: "Peer support probably buffers the effect.", sourceIds: [] },
      pack,
    );

    expect(result.value.kind).toBe("interpretation");
    expect(result.demotedClaims).toBe(1);
  });

  it("is a finding as soon as one source resolves", () => {
    const result = validateClaim(
      { text: "Load predicts exhaustion [S1] [S9].", sourceIds: ["S1", "S9"] },
      pack,
    );

    expect(result.value.kind).toBe("finding");
    expect(result.demotedClaims).toBe(0);
  });

  it("never lets the model set the kind itself", () => {
    // `kind` is set by the validator, not the model (§4). A response claiming
    // to be a finding with nothing behind it is exactly the case this stops.
    const result = validateClaim(
      {
        text: "Everyone agrees.",
        sourceIds: [],
        kind: "finding",
      } as never,
      pack,
    );

    expect(result.value.kind).toBe("interpretation");
  });
});

describe("rule 5 — a bare author-year fails the whole generation", () => {
  it("throws rather than stripping, so the caller can retry", () => {
    // Deliberately aggressive, per §8: correct output never contains a bare
    // author-year in the first place, because sources are named as [Sn] and
    // the UI renders the human-readable form.
    expect(() =>
      validateProse("As Smith (2019) shows, load predicts exhaustion [S1].", pack),
    ).toThrow(BareCitationError);
  });

  it("catches the parenthesised form too", () => {
    expect(() =>
      validateProse("Load predicts exhaustion (Reyes et al., 2021).", pack),
    ).toThrow(BareCitationError);
  });

  it("does not fire on a legitimate [Sn] marker", () => {
    expect(() => validateProse("Load predicts exhaustion [S1].", pack)).not.toThrow();
  });

  it("does not fire on a year with no name attached", () => {
    expect(() =>
      validateProse("Data were collected in 2019 across 14 schools [S2].", pack),
    ).not.toThrow();
  });
});

describe("rule 6 — the counts come back for logging", () => {
  it("reports drops, demotions and out-of-scope ids together", () => {
    const narrow: SourcePack = {
      byIndex: new Map([
        [1, "s-one"],
        [2, "s-elsewhere"],
      ]),
      allowed: new Set(["s-one"]),
    };

    const result = validateClaims(
      [
        { text: "A [S1] [S9].", sourceIds: ["S1", "S9"] },
        { text: "B [S2].", sourceIds: ["S2"] },
        { text: "C.", sourceIds: [] },
      ],
      narrow,
    );

    expect(result.droppedMarkers).toContain("S9");
    expect(result.outOfScopeIds).toContain("s-elsewhere");
    // B lost its only source to the scope check; C never had one.
    expect(result.demotedClaims).toBe(2);
  });
});

describe("building the pack", () => {
  it("numbers from one, in the order the sources were sent", () => {
    const built = buildSourcePack([
      { id: "s-a" },
      { id: "s-b" },
      { id: "s-c" },
    ]);

    expect(built.byIndex.get(1)).toBe("s-a");
    expect(built.byIndex.get(3)).toBe("s-c");
    expect(built.allowed).toEqual(new Set(["s-a", "s-b", "s-c"]));
  });

  it("allows exactly what it numbered, and nothing else", () => {
    // `allowed` is derived from the same list rather than passed in
    // separately, so the two cannot disagree about what was sent.
    const built = buildSourcePack([{ id: "s-a" }]);

    expect(built.allowed.has("s-a")).toBe(true);
    expect(built.allowed.has("s-b")).toBe(false);
  });
});

describe("the hallucinated-citation fixture", () => {
  // The Definition of Done names this test: a fabricated citation in a model
  // response is demonstrably stripped, provably, rather than asserted to work.
  const fixture = JSON.parse(
    readFileSync("test/fixtures/research/synthesis-hallucinated-citation.json", "utf8"),
  );

  const fixturePack: SourcePack = {
    byIndex: new Map([
      [1, "s-one"],
      [2, "s-elsewhere"],
      [3, "s-three"],
    ]),
    // S2 resolves to a real source that was not in the pack sent.
    allowed: new Set(["s-one", "s-three"]),
  };

  it("rejects the whole response for the bare author-year in it", () => {
    // Rule 5 outranks everything: the contradiction's explanation carries
    // "Smith (2019)", so the generation fails rather than being cleaned up.
    expect(() =>
      validateProse(fixture.contradictions[0].explanation, fixturePack),
    ).toThrow(BareCitationError);
  });

  it("strips the marker that resolves to nothing", () => {
    const result = validateClaim(fixture.themes[0].claims[0], fixturePack);

    expect(result.value.text).not.toContain("[S9]");
    expect(result.droppedMarkers).toEqual(["S9"]);
    // It keeps [S1], so it is still a finding rather than being thrown away.
    expect(result.value.sourceIds).toEqual(["s-one"]);
    expect(result.value.kind).toBe("finding");
  });

  it("drops the source that exists but was never sent", () => {
    const result = validateClaim(fixture.themes[1].claims[0], fixturePack);

    expect(result.outOfScopeIds).toEqual(["s-elsewhere"]);
    expect(result.value.sourceIds).toEqual([]);
    expect(result.value.kind).toBe("interpretation");
  });

  it("demotes the claim that anchors nothing", () => {
    const result = validateClaim(fixture.themes[2].claims[0], fixturePack);

    expect(result.value.kind).toBe("interpretation");
    expect(result.demotedClaims).toBe(1);
  });

  it("leaves no fabricated citation anywhere in what survives", () => {
    // The whole promise in one assertion: after validation, every source id on
    // every surviving claim is one the student actually uploaded.
    const claims = [
      ...fixture.themes.flatMap((theme: { claims: unknown[] }) => theme.claims),
      ...fixture.gapAnalysis.gaps,
    ];

    const result = validateClaims(claims as never, fixturePack);

    for (const claim of result.value) {
      for (const id of claim.sourceIds) {
        expect(fixturePack.allowed.has(id)).toBe(true);
      }
    }
  });
});
