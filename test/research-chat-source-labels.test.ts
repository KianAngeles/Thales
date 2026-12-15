import { describe, expect, it } from "vitest";
import {
  chatSourceCite,
  chatSourceLabel,
} from "@/src/features/research/domain/chat-source-labels";

describe("chatSourceLabel", () => {
  it("is Author Year · title", () => {
    expect(chatSourceLabel({ title: "Sleep", firstAuthorFamily: "Okano", year: 2019 })).toBe(
      "Okano 2019 · Sleep",
    );
  });

  it("omits missing parts", () => {
    expect(chatSourceLabel({ title: "Sleep", firstAuthorFamily: null, year: 2019 })).toBe("2019 · Sleep");
    expect(chatSourceLabel({ title: "Sleep", firstAuthorFamily: null, year: null })).toBe("Sleep");
  });

  it("collapses whitespace and newlines in the title", () => {
    expect(chatSourceLabel({ title: "Sleep\n and   school\n\nstart", firstAuthorFamily: "Okano", year: 2019 })).toBe(
      "Okano 2019 · Sleep and school start",
    );
  });

  it("cuts to 80 characters", () => {
    const label = chatSourceLabel({ title: "x".repeat(200), firstAuthorFamily: "Okano", year: 2019 });

    expect(label).toHaveLength(80);
    expect(label.endsWith("…")).toBe(true);
  });
});

describe("chatSourceCite", () => {
  it("is (Author Year)", () => {
    expect(chatSourceCite({ title: "T", firstAuthorFamily: "Okano", year: 2019 })).toBe("(Okano 2019)");
    expect(chatSourceCite({ title: "T", firstAuthorFamily: "Okano", year: null })).toBe("(Okano)");
  });

  it("uses the title cut on a word boundary when there is no author", () => {
    expect(
      chatSourceCite({
        title: "Sleep duration and academic performance in adolescents",
        firstAuthorFamily: null,
        year: 2019,
      }),
    ).toBe("(Sleep duration and academic… 2019)");
  });

  it("adds no ellipsis to a short title", () => {
    expect(chatSourceCite({ title: "Short title", firstAuthorFamily: null, year: null })).toBe("(Short title)");
  });
});
