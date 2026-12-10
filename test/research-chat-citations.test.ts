import { describe, expect, it } from "vitest";
import {
  RESEARCH_CHAT_CITATION_RULE,
  segmentResearchChatCitations,
  storeFindingCitations,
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
