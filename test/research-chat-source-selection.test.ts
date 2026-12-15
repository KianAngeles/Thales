import { describe, expect, it } from "vitest";
import {
  CHAT_SOURCE_CAP,
  RESEARCH_ASK_SUGGESTIONS,
  hasFollowUpCue,
  isWholeProjectQuestion,
  selectChatSources,
  type SelectableSource,
} from "@/src/features/research/domain/chat-source-selection";

function source(id: string, over: Partial<SelectableSource> = {}): SelectableSource {
  return {
    id,
    title: `Unrelated heading ${id} alpha${id} beta${id}`,
    firstAuthorFamily: `Family${id}`,
    year: 2020,
    objective: "",
    findings: [],
    relevance: "",
    ...over,
  };
}

function many(count: number, over: (i: number) => Partial<SelectableSource> = () => ({})) {
  return Array.from({ length: count }, (_, i) => source(`s${i + 1}`, over(i)));
}

describe("selectChatSources", () => {
  it("sends everything for a small project", () => {
    const result = selectChatSources({ question: "sleep and grades", recentCitedIds: [], sources: many(4) });
    expect(result).toEqual({ ids: ["s1", "s2", "s3", "s4"], mode: "all", reason: "small-project" });
    expect(CHAT_SOURCE_CAP).toBe(5);
  });

  it("sends everything for a whole-project question", () => {
    const sources = many(12);
    const result = selectChatSources({ question: "compare my sources", recentCitedIds: [], sources });
    expect(result.reason).toBe("whole-project");
    expect(result.mode).toBe("all");
    expect(result.ids).toEqual(sources.map((s) => s.id));
  });

  it("treats the suggestion chips as whole-project", () => {
    for (const text of RESEARCH_ASK_SUGGESTIONS) expect(isWholeProjectQuestion(text)).toBe(true);
    expect(isWholeProjectQuestion("What do all of my papers say?")).toBe(true);
    expect(isWholeProjectQuestion("Explain Okano 2019")).toBe(false);
  });

  it("sends only a named paper, without falling back", () => {
    const sources = many(12, (i) => (i === 3 ? { firstAuthorFamily: "Okano", year: 2019 } : {}));
    const result = selectChatSources({ question: "Explain Okano 2019", recentCitedIds: [], sources });
    expect(result).toEqual({ ids: ["s4"], mode: "subset", reason: "subset" });
  });

  it("does not add recent papers to a named question that has no cue", () => {
    const sources = many(12, (i) => (i === 3 ? { firstAuthorFamily: "Okano", year: 2019 } : {}));
    const result = selectChatSources({ question: "Explain Okano 2019", recentCitedIds: ["s6", "s7"], sources });
    expect(result.ids).toEqual(["s4"]);
  });

  it("names a source by a distinctive 3-word title phrase", () => {
    const sources = many(8, (i) =>
      i === 2 ? { title: "Delayed school start times and teen wellbeing" } : { title: `Generic paper ${i} on other things` },
    );
    const result = selectChatSources({ question: "Summarise Delayed school start times please", recentCitedIds: [], sources });
    expect(result.ids).toEqual(["s3"]);
  });

  it("does not name a source by a title phrase shared with another source", () => {
    const sources = many(8, (i) => ({ title: `Sleep and school outcomes ${i}x` }));
    const result = selectChatSources({ question: "tell me about sleep and school", recentCitedIds: [], sources });
    expect(result.reason).toBe("no-match");
  });

  it("does not name a source by a grammatical title phrase with fewer than two topic words", () => {
    const sources = many(7, (i) => ({
      title: i === 0 ? "The effect of caffeine on adolescent sleep"
        : i === 1 ? "Screen time on adolescent sleep quality"
        : `Trial ${i}x on adolescent sleep`,
    }));
    const result = selectChatSources({ question: "What is the effect of screens on adolescent sleep?", recentCitedIds: [], sources });
    expect(result.ids).toHaveLength(7);
    expect(result).toMatchObject({ mode: "all", reason: "no-match" });
  });

  it("falls back to all when more than 5 are named", () => {
    const sources = many(8, (i) => ({ firstAuthorFamily: ["Aaa", "Bbb", "Ccc", "Ddd", "Eee", "Fff", "Ggg", "Hhh"][i] }));
    const result = selectChatSources({ question: "Aaa, Bbb, Ccc, Ddd, Eee and Fff", recentCitedIds: [], sources });
    expect(result.reason).toBe("named-many");
    expect(result.mode).toBe("all");
    expect(result.ids).toHaveLength(8);
  });

  it("matches a family name as a whole word only", () => {
    const sources = many(8, (i) => (i === 0 ? { firstAuthorFamily: "Lee", title: "Something else entirely here" } : {}));
    const result = selectChatSources({ question: "does sleep matter", recentCitedIds: [], sources });
    expect(result.ids).not.toEqual(["s1"]);
    expect(result.reason).toBe("no-match");
  });

  it("sends the recently cited papers for 'what about the second one?'", () => {
    const result = selectChatSources({
      question: "what about the second one?",
      recentCitedIds: ["s5", "s2", "s7"],
      sources: many(10),
    });
    expect(result).toEqual({ ids: ["s5", "s2", "s7"], mode: "subset", reason: "subset" });
  });

  it("ignores recently cited ids that are not sources", () => {
    const result = selectChatSources({ question: "why is that?", recentCitedIds: ["gone", "s2"], sources: many(10) });
    expect(result.ids).toEqual(["s2"]);
  });

  it("picks the cards that match the topic", () => {
    const sources = many(10, (i) =>
      i === 1 || i === 4 || i === 8 ? { title: `Sleep and grades study ${i}` } : {},
    );
    const result = selectChatSources({ question: "sleep and grades", recentCitedIds: [], sources });
    expect(result).toEqual({ ids: ["s2", "s5", "s9"], mode: "subset", reason: "subset" });
  });

  it("scores title hits above body hits and caps at 5", () => {
    const sources = many(10, (i) =>
      i < 5 ? { title: `Homework ${i}x`, objective: "homework outcomes" } : {},
    );
    sources[6] = { ...sources[6], title: "Homework burden in grades" };
    const result = selectChatSources({ question: "homework burden", recentCitedIds: [], sources });
    expect(result.ids).toHaveLength(5);
    expect(result.ids[0]).toBe("s7");
  });

  it("puts named first, then follow-ups, up to the cap", () => {
    const sources = many(10, (i) => (i < 2 ? { firstAuthorFamily: i === 0 ? "Okano" : "Marsh" } : {}));
    const result = selectChatSources({
      question: "Okano and Marsh, why?",
      recentCitedIds: ["s6", "s7", "s8", "s9"],
      sources,
    });
    expect(result.ids).toEqual(["s1", "s2", "s6", "s7", "s8"]);
  });

  it("falls back to all with a single weak topic match", () => {
    const sources = many(10, (i) => (i === 3 ? { title: "Sleep matters" } : {}));
    const result = selectChatSources({ question: "sleep", recentCitedIds: [], sources });
    expect(result).toEqual({ ids: sources.map((s) => s.id), mode: "all", reason: "no-match" });
  });

  it("ignores terms shared by most of the sources", () => {
    const sources = many(10, (i) => ({ title: `Teenagers study ${i}x`, objective: i === 2 ? "lunchtime snacks" : "teenagers" }));
    const result = selectChatSources({ question: "teenagers lunchtime snacks", recentCitedIds: [], sources });
    expect(result.reason).toBe("no-match");
  });
});

describe("hasFollowUpCue", () => {
  it("spots follow-ups", () => {
    expect(hasFollowUpCue("what about the second one?")).toBe(true);
    expect(hasFollowUpCue("why?")).toBe(true);
    expect(hasFollowUpCue("tell me more about that study")).toBe(true);
    expect(hasFollowUpCue("sleep and grades")).toBe(false);
  });
});
