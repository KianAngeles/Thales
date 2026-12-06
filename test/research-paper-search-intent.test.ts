import { describe, expect, it } from "vitest";
import { parsePaperSearchRequest } from "@/src/features/research/domain/paper-search-intent";

describe("parsePaperSearchRequest", () => {
  it.each([
    ["find papers on sleep and memory", "sleep and memory"],
    ["Search for studies about remote work", "remote work"],
    ["look up articles on CRISPR ethics", "CRISPR ethics"],
    ["can you suggest some literature on urban heat islands", "urban heat islands"],
    ["Please find papers on sleep.", "sleep"],
    ["find   papers   on   sleep   and   memory?!", "sleep and memory"],
  ])("matches %s", (text, query) => {
    expect(parsePaperSearchRequest(text)).toEqual({ query });
  });

  it("reads a year", () => {
    expect(parsePaperSearchRequest("find me sources about inflation since 2019")).toEqual({
      query: "inflation",
      fromYear: 2019,
    });
  });

  it("reads open access", () => {
    expect(parsePaperSearchRequest("open access papers on dementia")).toEqual({
      query: "dementia",
      openAccessOnly: true,
    });
  });

  it.each([
    "what do my papers say about sleep",
    "summarize the sources I added",
    "find the methodology in my sources",
    "find papers on sleep in my project",
    "papers",
    "find papers",
    "find papers on ab",
    "find papers on " + "x".repeat(300),
  ])("does not match %s", (text) => {
    expect(parsePaperSearchRequest(text)).toBeNull();
  });
});
