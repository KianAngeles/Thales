import { describe, expect, it } from "vitest";
import {
  RESEARCH_CHAT_CITATION_RULE,
  segmentResearchChatCitations,
  storeFindingCitations,
  historyFindingCitations,
} from "@/src/features/research/domain/chat-citations";

const sources = ["src-a", "src-b", "src-c"];
const findings = { "src-b": ["f1", "f2", "f3"], "src-c": ["", "g2"] };
const citations = (text: string) =>
  segmentResearchChatCitations(text, sources, findings).filter((part) => part.kind === "citation");

describe("finding citations", () => {
  it("tells the model how to point at a finding and never to write pages", () => {
    expect(RESEARCH_CHAT_CITATION_RULE).toContain("[S2.3]");
    expect(RESEARCH_CHAT_CITATION_RULE).toContain("Never write page numbers");
  });

  it("asks for each citation beside its claim, by finding when there is one", () => {
    expect(RESEARCH_CHAT_CITATION_RULE).toContain(
      "Put each citation right after the claim it supports, not once at the end of a paragraph. Copy labels exactly as the notes show them, one label per bracket. When a claim comes from a numbered finding, cite that finding: [S2.3] is source 2, finding 3. Cite the source alone, such as [S1], only for something that is not a numbered finding, such as its aim, method, sample or limitations, or when you are not sure which finding it is.",
    );
    expect(RESEARCH_CHAT_CITATION_RULE).not.toContain("only allowed citation format");
  });

  it("keeps the limits on what a citation may be", () => {
    for (const kept of [
      "cite only the 1 to 3 sources that directly support it. Three is a hard maximum per claim",
      "Never use bare numbers, numeric ranges, comma-separated labels, source IDs, or the whole pack, or write authors, years, or titles as citations.",
      "If no source supports a claim, say so.",
    ]) expect(RESEARCH_CHAT_CITATION_RULE).toContain(kept);
  });

  it("resolves [S2.3] to source 2 and its third finding id", () => {
    expect(citations("Claim [S2.3].")).toEqual([{ kind: "citation", sourceId: "src-b", findingId: "f3" }]);
  });

  it("falls back to the paper when the finding does not exist", () => {
    expect(citations("Claim [S2.9].")).toEqual([{ kind: "citation", sourceId: "src-b" }]);
  });

  it("falls back to the paper when no finding map is given", () => {
    expect(segmentResearchChatCitations("[S2.3]", sources).filter((p) => p.kind === "citation"))
      .toEqual([{ kind: "citation", sourceId: "src-b" }]);
  });

  it("keeps a finding without a stored id as its own number but paper only", () => {
    expect(citations("[S3.1][S3.2]")).toEqual([
      { kind: "citation", sourceId: "src-c" },
      { kind: "citation", sourceId: "src-c", findingId: "g2" },
    ]);
  });

  it("leaves an unknown source unresolved", () => {
    expect(citations("Claim [S9.1].")).toEqual([{ kind: "citation", sourceId: null }]);
  });

  it("drops a page label inside a citation group", () => {
    expect(citations("Claim [S1, p. 12].")).toEqual([{ kind: "citation", sourceId: "src-a" }]);
    expect(citations("Claim [S1, pp. 12, 14].")).toEqual([{ kind: "citation", sourceId: "src-a" }]);
    expect(citations("Claim [S1, page 3][S2, p.4]")).toEqual([
      { kind: "citation", sourceId: "src-a" },
      { kind: "citation", sourceId: "src-b" },
    ]);
  });

  it("round-trips the stored form", () => {
    expect(citations("Claim [@src-b#f2].")).toEqual([{ kind: "citation", sourceId: "src-b", findingId: "f2" }]);
    expect(citations("Claim [@src-b].")).toEqual([{ kind: "citation", sourceId: "src-b" }]);
    expect(citations("Claim [@nope#f2].")).toEqual([{ kind: "citation", sourceId: null }]);
  });

  it("still counts [S2.1][S2.3] as sources, one chip each", () => {
    expect(citations("[S2.1][S2.3]")).toHaveLength(2);
  });
});

describe("storeFindingCitations", () => {
  it("rewrites [S2.3] to the stable form", () => {
    expect(storeFindingCitations("A [S2.3] and [S2.1][S3.2].", sources, findings))
      .toBe("A [@src-b#f3] and [@src-b#f1][@src-c#g2].");
  });

  it("leaves [S2], unresolvable findings as [S2], and prose page mentions alone", () => {
    expect(storeFindingCitations("See page 12 [S2] and [S2.9] and [S3.1].", sources, findings))
      .toBe("See page 12 [S2] and [S2] and [S3].");
    expect(storeFindingCitations("Plain text, p. 4.", sources, findings)).toBe("Plain text, p. 4.");
  });

  it("keeps a multi-label group together", () => {
    expect(storeFindingCitations("[S1, S2.2]", sources, findings)).toBe("[S1, @src-b#f2]");
  });
});

describe("historyFindingCitations", () => {
  it("turns stored references back into this pack's labels", () => {
    expect(historyFindingCitations("A [@src-b#f3] and [@src-b#f1][@src-c#g2].", sources, findings))
      .toBe("A [S2.3] and [S2.1][S3.2].");
    expect(historyFindingCitations("Paper [@src-a] here.", sources, findings)).toBe("Paper [S1] here.");
  });

  it("cites the paper when the finding is gone from this pack", () => {
    expect(historyFindingCitations("Claim [@src-b#gone].", sources, findings)).toBe("Claim [S2].");
    expect(historyFindingCitations("Claim [@src-a#f1].", sources, findings)).toBe("Claim [S1].");
  });

  it("drops a reference to a source that is not in this pack", () => {
    expect(historyFindingCitations("Claim [@removed#f1].", sources, findings)).toBe("Claim.");
    expect(historyFindingCitations("Claim [@removed][S1].", sources, findings)).toBe("Claim [S1].");
    expect(historyFindingCitations("Claim [@removed, @src-b#f2].", sources, findings)).toBe("Claim [S2.2].");
  });

  describe("with labels for papers outside the pack", () => {
    const cites = { gone1: "(Okano 2019)", gone2: "(Sleep quality and GPA…)" };

    it("labels a paper outside the pack and keeps in-pack ones as S labels", () => {
      expect(historyFindingCitations("A [@gone1#x] and [@src-b#f1].", sources, findings, cites))
        .toBe("A (Okano 2019) and [S2.1].");
      expect(historyFindingCitations("A [@gone2].", sources, findings, cites)).toBe("A (Sleep quality and GPA…).");
    });

    it("renders a mixed bracket as the S label then the cite, once per paper", () => {
      expect(historyFindingCitations("A [@src-a, @gone1#x, @gone1].", sources, findings, cites)).toBe("A [S1] (Okano 2019).");
      expect(historyFindingCitations("A [@gone1, @src-a].", sources, findings, cites)).toBe("A [S1] (Okano 2019).");
    });

    it("still drops a paper that is neither in the pack nor labelled", () => {
      expect(historyFindingCitations("A [@removed#f1].", sources, findings, cites)).toBe("A.");
      expect(historyFindingCitations("A [@removed, @gone1].", sources, findings, cites)).toBe("A (Okano 2019).");
    });
  });

  it("leaves pack labels, prose and other brackets alone", () => {
    expect(historyFindingCitations("See [S2] and [note] and p. 4.", sources, findings))
      .toBe("See [S2] and [note] and p. 4.");
  });

  it("round-trips what storeFindingCitations wrote", () => {
    const reply = "A [S2.3] and [S3.2], with [S1].";
    expect(historyFindingCitations(storeFindingCitations(reply, sources, findings), sources, findings)).toBe(reply);
  });
});

// Label styles Groq (openai/gpt-oss-120b) wrote in eight recorded answers.
describe("label styles other than [S1.1]", () => {
  const ids = ["morgan"];
  const ordered = { morgan: ["f1", "f2", "f3", "f4"] };
  const chips = (text: string) =>
    segmentResearchChatCitations(text, ids, ordered).flatMap((part) => part.kind === "citation" ? [part.findingId ?? part.sourceId] : []);
  const store = (text: string) => storeFindingCitations(text, ids, ordered);
  const Z = "\u200b";

  it.each([
    ["finding 1", "Weaker control. [S1.F1][S1.F2][S1.F3]", ["f1", "f2", "f3"]],
    ["finding 2", "Weaker control [ S1.1 ]. It stayed modest [ S1.3 ][ S1.4 ].", ["f1", "f3", "f4"]],
    ["finding 3", `Weaker control [${Z}S1.F1]. It stayed modest [${Z}S1.F3][${Z}S1.F4].`, ["f1", "f3", "f4"]],
    ["findings 4 and 5", `Weaker control [${Z}S1.1]${Z}. Larger for switching [${Z}S1.2].`, ["f1", "f2"]],
    ["methods 1 and 2", "**Sample:** 337 adolescents【S1】", ["morgan"]],
    ["method 3", "337 adolescents.\n\n[S1]", ["morgan"]],
  ])("reads recorded style: %s", (_, text, expected) => {
    expect(chips(text)).toEqual(expected);
    expect(chips(store(text))).toEqual(expected);
  });

  it("stores each style as a label the app already reads", () => {
    expect(store("A [S1.F1].")).toBe("A [@morgan#f1].");
    expect(store(`A [${Z}S1.F2].`)).toBe("A [@morgan#f2].");
    expect(store("A【S1】.")).toBe("A[S1].");
    expect(store("A【S1.1】.")).toBe("A[@morgan#f1].");
    expect(store("A【S1†L3-L5, page 2】.")).toBe("A[S1].");
    expect(store("A【S1†Table [2]】.")).toBe("A[S1].");
  });

  it("reads each label of a group, and drops a page label as before", () => {
    expect(chips("A 【S1.1, S1.F2】.")).toEqual(["f1", "f2"]);
    expect(chips("A [S1.F1, p. 8].")).toEqual(["f1"]);
  });

  it("keeps a rewritten label a citation, not the start of a Markdown link", () => {
    expect(store("A 【S1】(2021).")).toBe("A [S1] (2021).");
    expect(store("【S1】: Morgan")).toBe("[S1] : Morgan");
    expect(store("- 【S1】: Morgan")).toBe("- [S1] : Morgan");
    expect(store("Two findings follow 【S1】: sleep fell.")).toBe("Two findings follow [S1]: sleep fell.");
  });

  it("reads a label inside another bracket", () => {
    expect(chips("A [see 【S1.1】].")).toEqual(["f1"]);
    expect(chips("A 【[S1.F2]】.")).toEqual(["f2"]);
  });

  it("cites the paper when the finding number does not exist", () => {
    expect(chips("A [S1.F9].")).toEqual(["morgan"]);
    expect(store("A 【S1.F9】.")).toBe("A [S1].");
  });

  it.each([
    "She used 【重要】 and 【S-curve】 in the title.",
    "Stage 【S1 phase】 comes first.",
    `A zero${Z}width character in prose, and [a${Z} note] too.`,
    "An unfinished 【S1",
    "Press [F1] for help.",
  ])("guard: leaves other text exactly as written: %s", (text) => {
    expect(store(text)).toBe(text);
    expect(segmentResearchChatCitations(text, ids, ordered)).toEqual([{ kind: "text", value: text }]);
  });
});
