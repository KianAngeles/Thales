import { describe, expect, it } from "vitest";
import { ResearchSourceOrigin } from "@prisma/client";
import {
  hasCaution,
  readCredibility,
} from "@/src/features/research/domain/credibility";
import {
  formatAuthorList,
  readAuthors,
} from "@/src/features/research/domain/source-fields";

// Credibility observations, and the author line beside them.
//
// The rule these tests defend is the one in research-workspace.md §2:
// observations, never a trust score. Nothing here may return a number, a
// grade, or a verdict — every assertion below is about what is *said*, and
// there is one holding the line that silence is not an endorsement.

const now = new Date("2026-09-05T00:00:00.000Z");

const base = {
  year: 2022,
  publication: "Philippine Journal of Education",
  publisher: null,
  doi: "10.1234/pje.2022.5",
  url: "https://example.org/paper",
  origin: ResearchSourceOrigin.UPLOAD,
  sample: null,
};

function ids(input: Parameters<typeof readCredibility>[0]) {
  return readCredibility(input, now).map((entry) => entry.id);
}

describe("what is worth remarking on", () => {
  it("states the year and the venue for an ordinary recent paper", () => {
    expect(ids(base)).toEqual(["year", "venue"]);
    expect(hasCaution(readCredibility(base, now))).toBe(false);
  });

  it("flags a source with no year, which most styles cannot cite", () => {
    expect(ids({ ...base, year: null })).toContain("no-year");
  });

  it("flags a paper old enough to be worth justifying", () => {
    const observations = readCredibility({ ...base, year: 2010 }, now);

    expect(observations.map((entry) => entry.id)).toContain("dated");
    // The wording matters as much as the flag: a 1970s paper can be the
    // canonical one, and the observation must not read as a verdict.
    expect(observations.find((entry) => entry.id === "dated")?.label).toMatch(
      /foundational/i,
    );
  });

  it("does not flag a paper just inside the window", () => {
    expect(ids({ ...base, year: now.getFullYear() - 10 })).not.toContain("dated");
  });

  it("flags a self-publishing platform without dismissing it", () => {
    const observations = readCredibility(
      { ...base, url: "https://someone.medium.com/a-post" },
      now,
    );

    expect(observations.map((entry) => entry.id)).toContain("self-published");
    expect(
      observations.find((entry) => entry.id === "self-published")?.label,
    ).toMatch(/may still be worth citing/i);
  });

  it("survives a url that is not a url", () => {
    expect(() => readCredibility({ ...base, url: "not a url" }, now)).not.toThrow();
    expect(ids({ ...base, url: "not a url" })).not.toContain("self-published");
  });

  it("flags a missing DOI on an uploaded paper", () => {
    expect(ids({ ...base, doi: null })).toContain("no-doi");
  });

  it("does not flag a missing DOI on a hand-entered book", () => {
    // A book or an interview having no DOI is the normal state, not a gap.
    // Flagging it would teach the student to ignore the flag.
    expect(
      ids({ ...base, doi: null, origin: ResearchSourceOrigin.MANUAL }),
    ).not.toContain("no-doi");
  });

  it("does not flag a missing venue on a hand-entered source either", () => {
    expect(
      ids({
        ...base,
        publication: null,
        publisher: null,
        origin: ResearchSourceOrigin.MANUAL,
      }),
    ).not.toContain("no-venue");
  });

  it("falls back to the publisher when there is no journal", () => {
    expect(
      ids({ ...base, publication: null, publisher: "Ateneo Press" }),
    ).toContain("venue");
  });

  it("repeats the sample only as the card reported it", () => {
    const observations = readCredibility(
      { ...base, sample: "412 teachers across 14 schools" },
      now,
    );

    expect(observations.find((entry) => entry.id === "sample")?.label).toContain(
      "as reported",
    );
  });
});

describe("observations, never a score", () => {
  it("says nothing at all rather than giving an all-clear", () => {
    // "No concerns found" would be a judgement dressed as an absence, from a
    // module that has read none of the paper. Silence is the honest output.
    const observations = readCredibility(
      {
        ...base,
        publication: null,
        publisher: null,
        doi: null,
        origin: ResearchSourceOrigin.MANUAL,
        year: null,
      },
      now,
    );

    expect(observations.map((entry) => entry.id)).toEqual(["no-year"]);
  });

  it("never returns a number, a grade, or a verdict", () => {
    for (const observation of readCredibility({ ...base, year: 2005 }, now)) {
      expect(observation).not.toHaveProperty("score");
      expect(observation).not.toHaveProperty("rating");
      expect(observation.tone === "note" || observation.tone === "caution").toBe(
        true,
      );
    }
  });
});

describe("the author line", () => {
  it("drops an entry with no family name, which no style can render", () => {
    expect(
      readAuthors([{ family: "Reyes", given: "A." }, { given: "B." }]),
    ).toEqual([{ family: "Reyes", given: "A." }]);
  });

  it("never throws on a Json column holding something else", () => {
    for (const value of [null, "authors", 42, [1, 2], [{ family: 7 }]]) {
      expect(() => readAuthors(value)).not.toThrow();
    }
  });

  it("reads one, two, and many differently", () => {
    const one = [{ family: "Reyes", given: "A." }];
    const two = [...one, { family: "Santos", given: "B." }];
    const four = [
      ...two,
      { family: "Cruz", given: "C." },
      { family: "Lim", given: "D." },
    ];

    expect(formatAuthorList(one)).toBe("Reyes");
    expect(formatAuthorList(two)).toBe("Reyes and Santos");
    expect(formatAuthorList(four)).toBe("Reyes and 3 others");
  });

  it("is empty when there are no authors", () => {
    expect(formatAuthorList([])).toBe("");
  });
});
