import { describe, expect, it } from "vitest";
import {
  RESEARCH_CHAT_CITATION_RULE,
  segmentResearchChatCitations,
} from "@/src/features/research/domain/chat-citations";
import { BARE_CITATION_PATTERNS } from "@/src/features/research/domain/bare-citations";

const ids = ["src-a", "src-b"];
const morgan2021 = { "src-a": { family: "Morgan", year: 2021 }, "src-b": { family: "van der Berg", year: 2018 } };
const segment = (text: string, authors: Parameters<typeof segmentResearchChatCitations>[3] = morgan2021) =>
  segmentResearchChatCitations(text, ids, {}, authors);
const badges = (text: string, authors?: Parameters<typeof segmentResearchChatCitations>[3]) =>
  segment(text, authors).filter((part) => part.kind === "citation" && part.sourceId === null).length;

describe("an author-year right before its own citation chip", () => {
  it("stays plain text when the chip's source has that first author and year", () => {
    expect(segment("Morgan and De Leon (2021) [S1] report weaker control.")).toEqual([
      { kind: "text", value: "Morgan and De Leon (2021) " },
      { kind: "citation", sourceId: "src-a" },
      { kind: "text", value: " report weaker control." },
    ]);
  });

  it("stays plain with no space before the chip, and for a stored chip", () => {
    expect(badges("Morgan and De Leon (2021)[S1] report.")).toBe(0);
    expect(badges("Morgan (2021) [@src-a] report.")).toBe(0);
  });

  it("keeps the badge when the chip's paper is from another year, and the badge takes the whole name", () => {
    const parts = segment("Morgan and De Leon (2021) [S1] report.", { "src-a": { family: "Morgan", year: 2019 } });
    expect(parts[0]).toEqual({ kind: "citation", sourceId: null });
    expect(parts.filter((part) => part.kind === "citation")).toEqual([
      { kind: "citation", sourceId: null },
      { kind: "citation", sourceId: "src-a" },
    ]);
    expect(parts.some((part) => part.kind === "text" && /Morgan|De/.test(part.value))).toBe(false);
  });

  it("keeps the badge when the chip's first author is someone else", () => {
    expect(badges("Keller (2021) [S1] report.", { "src-a": { family: "Morgan", year: 2021 } })).toBe(1);
  });

  it("keeps the badge with no chip after it", () => {
    expect(badges("Smith (2020) found the opposite.")).toBe(1);
    expect(badges("Morgan (2021) found it. Later [S1] agreed.")).toBe(1);
  });

  it("keeps the badge when the chip does not resolve", () => {
    expect(badges("Morgan (2021) [S9] report.")).toBe(2);
  });

  it("matches a multi-word surname with et al.", () => {
    expect(segment("As van der Berg et al. (2018) [S2] show.")).toEqual([
      { kind: "text", value: "As van der Berg et al. (2018) " },
      { kind: "citation", sourceId: "src-b" },
      { kind: "text", value: " show." },
    ]);
  });

  it("matches when the stored family leaves the particles out", () => {
    expect(badges("van der Berg et al. (2018) [S2] show.", { "src-b": { family: "Berg", year: 2018 } })).toBe(0);
  });

  it("badges a multi-word surname whole when it does not match", () => {
    const parts = segment("As van der Berg et al. (2018) show.");
    expect(parts).toEqual([
      { kind: "text", value: "As " },
      { kind: "citation", sourceId: null },
      { kind: "text", value: " show." },
    ]);
  });

  it("keeps the badge for an author-year in brackets, chip or not", () => {
    expect(badges("A claim (Morgan, 2021) [S1].")).toBe(1);
  });

  it("keeps the badge when no author data is given", () => {
    expect(segmentResearchChatCitations("Morgan (2021) [S1] report.", ids)
      .filter((part) => part.kind === "citation" && part.sourceId === null)).toHaveLength(1);
  });
});

describe("an author-year before a run of chips", () => {
  const run = { "src-a": { family: "Morgan", year: 2021 }, "src-b": { family: "van der Berg", year: 2018 } };

  it("stays plain when a later chip in the run matches", () => {
    expect(badges("Morgan (2021) [S2][S1] report.", run)).toBe(0);
    expect(badges("Morgan (2021) [S2] [S1] report.", run)).toBe(0);
    expect(badges("Morgan (2021) [S2, S1] report.", run)).toBe(0);
  });

  it("stays plain when the chip is after a non-breaking space", () => {
    expect(badges("Morgan (2021)\u00a0[S1] report.", run)).toBe(0);
    expect(badges("Morgan (2021) \u00a0[S2]\u00a0[S1] report.", run)).toBe(0);
  });

  it("keeps the chips themselves when the badge goes", () => {
    expect(segment("Morgan (2021) [S2][S1].", run).filter((part) => part.kind === "citation")).toEqual([
      { kind: "citation", sourceId: "src-b" },
      { kind: "citation", sourceId: "src-a" },
    ]);
  });

  it("guard: keeps the badge when no chip in the run matches", () => {
    expect(badges("Morgan (2021) [S2][S3] report.", run)).toBe(2);
    expect(badges("Morgan (2021) [S2] [S2] report.", run)).toBe(1);
  });

  it("guard: a matching chip after prose does not count", () => {
    expect(badges("Morgan (2021) [S2] and [S1] report.", run)).toBe(1);
  });
});

describe("the chat citation rule", () => {
  it("tells the model not to put a year in brackets after author names", () => {
    expect(RESEARCH_CHAT_CITATION_RULE).toContain(
      "Don't write a year in brackets after author names; the citation chip shows it.",
    );
  });
});

describe("bare author-year patterns", () => {
  const found = (text: string) =>
    BARE_CITATION_PATTERNS.flatMap((pattern) => [...text.matchAll(pattern)].map((match) => match[0]));

  it("still finds an author-year inside quotes or after an apostrophe or hyphen prefix", () => {
    expect(found("'Smith (2019)' said")).toEqual(["Smith (2019)"]);
    expect(found("al-Farabi (2019) argued")).toEqual(["al-Farabi (2019)"]);
    expect(found("d'Souza (2020) found")).toEqual(["d'Souza (2020)"]);
  });

  it("never starts inside a word", () => {
    expect(found("the iPhone (2019) launch")).toEqual([]);
  });
});
