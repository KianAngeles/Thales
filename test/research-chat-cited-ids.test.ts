import { describe, expect, it } from "vitest";
import {
  citedSourceIds,
  historyFindingCitations,
  stableSourceCitations,
} from "@/src/features/research/domain/chat-citations";
import {
  continueResearchReply,
  recentCitedSourceIds,
  storeResearchCard,
  storeResearchReply,
} from "@/src/features/research/domain/chat-reply";

describe("stableSourceCitations", () => {
  it("names a stored [S2] by the source the reply was given, leaving the rest alone", () => {
    expect(stableSourceCitations("A [S2], B [S1, S3] and [@x#f1]. See [this].", ["a", "b", "c"]))
      .toBe("A [@b], B [@a, @c] and [@x#f1]. See [this].");
  });

  it("cites the paper for an old [S2.3], and leaves a label past the pack or with no pack as it was", () => {
    expect(stableSourceCitations("A [S2.3] [S9].", ["a", "b"])).toBe("A [@b] [S9].");
    expect(stableSourceCitations("A [S1].", [])).toBe("A [S1].");
  });

  it("lets history relabel a reply given another pack: no stale S label survives", () => {
    const stored = stableSourceCitations("Sleep helps [S2]; noise hurts [S1].", ["noise", "sleep"]);
    expect(historyFindingCitations(stored, ["sleep"], {}, { noise: "(Okano 2019)" }))
      .toBe("Sleep helps [S1]; noise hurts (Okano 2019).");
  });
});

describe("citedSourceIds", () => {
  it("reads stored ids in citation order, once each", () => {
    expect(citedSourceIds("A [@b#f1] and [@a][@b], then [@c, @a#f2]. [S1] [not one]")).toEqual(["b", "a", "c"]);
  });
});

describe("recentCitedSourceIds", () => {
  const user = (content: string) => ({ role: "USER", content });
  const reply = (content: string, researchSourceIds: string[] = []) => ({ role: "ASSISTANT", content, researchSourceIds });
  const card = storeResearchCard({ kind: "no-sources", suggestQuery: "sleep" });

  it("takes the last two model replies, most recent first, de-duplicated, skipping cards", () => {
    const messages = [
      user("q1"), reply("Old [S1].", ["old"]),
      user("q2"), reply("Earlier [S1][S2].", ["a", "b"]),
      user("q3"), reply(storeResearchReply("Latest [@c#f1] and [S2].", true), ["c", "b"]),
      user("find papers"), reply(card),
    ];
    expect(recentCitedSourceIds(messages)).toEqual(["c", "b", "a"]);
  });

  it("counts a reply that cited nothing, and is empty with no replies", () => {
    expect(recentCitedSourceIds([user("q"), reply("Cited [S1].", ["a"]), user(continueResearchReply), reply("Nothing.", ["a"]), user("q2"), reply("None.", ["a"])])).toEqual([]);
    expect(recentCitedSourceIds([user("q")])).toEqual([]);
  });
});
