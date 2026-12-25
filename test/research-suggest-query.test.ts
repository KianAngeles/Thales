import { describe, expect, it } from "vitest";
import { suggestSearchQuery } from "@/src/features/research/domain/suggest-query";

// The no-sources card's "Find papers on …" query: the student's own words when
// they make a search, else the research question, else the title.

const project = { title: "Screen time and sleep among senior high students", researchQuestion: "Does screen time shorten sleep?" };

describe("suggestSearchQuery", () => {
  it("uses the student's message with leading question words and the question mark stripped", () => {
    expect(suggestSearchQuery("What is the effect of screen time on sleep?", project)).toBe("the effect of screen time on sleep");
    expect(suggestSearchQuery("how does caffeine affect memory", project)).toBe("caffeine affect memory");
    expect(suggestSearchQuery("  sleep and memory in teens  ", project)).toBe("sleep and memory in teens");
  });

  it("falls back to the research question when what is left is under 3 or over 300 characters", () => {
    expect(suggestSearchQuery("Why?", project)).toBe("Does screen time shorten sleep?");
    expect(suggestSearchQuery("what is it", project)).toBe("Does screen time shorten sleep?");
    const words = (length: number) => ("sleep ".repeat(60)).slice(0, length - 2) + "zz";
    expect(suggestSearchQuery(words(301), project)).toBe("Does screen time shorten sleep?");
    expect(suggestSearchQuery(words(300), project)).toBe(words(300));
    expect(suggestSearchQuery("ab cd", project)).toBe("ab cd");
  });

  it("falls back when the message is not a topic: a greeting, small talk, or under 2 meaningful words", () => {
    expect(suggestSearchQuery("hello", project)).toBe("Does screen time shorten sleep?");
    expect(suggestSearchQuery("thanks!", project)).toBe("Does screen time shorten sleep?");
    expect(suggestSearchQuery("Hi there", project)).toBe("Does screen time shorten sleep?");
    expect(suggestSearchQuery("ok test", project)).toBe("Does screen time shorten sleep?");
    expect(suggestSearchQuery("Can you help me?", project)).toBe("Does screen time shorten sleep?");
    expect(suggestSearchQuery("how are you", project)).toBe("Does screen time shorten sleep?");
    expect(suggestSearchQuery("caffeine", project)).toBe("Does screen time shorten sleep?");
    expect(suggestSearchQuery("thanks", { title: "Short title", researchQuestion: null })).toBe("Short title");
  });

  it("keeps a message with 2 or more meaningful words as it is", () => {
    expect(suggestSearchQuery("sleep and grades", project)).toBe("sleep and grades");
    expect(suggestSearchQuery("How does social media use affect students' sleep quality?", project))
      .toBe("social media use affect students' sleep quality");
  });

  it("falls back to the title, cut to 120 characters at a word boundary, when there is no research question", () => {
    expect(suggestSearchQuery("?", { title: "Short title", researchQuestion: null })).toBe("Short title");
    const long = ("word ".repeat(30) + "end").trim();
    const cut = suggestSearchQuery("?", { title: long, researchQuestion: "  " });
    expect(cut.length).toBeLessThanOrEqual(120);
    expect(long.startsWith(cut)).toBe(true);
    expect(cut.endsWith("word")).toBe(true);
    expect(suggestSearchQuery("?", { title: "x".repeat(200), researchQuestion: null })).toBe("x".repeat(120));
  });
});
