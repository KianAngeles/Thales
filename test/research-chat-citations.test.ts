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
