import { beforeEach, describe, expect, it, vi } from "vitest";
import { ResearchSourceAccess, ResearchSourceState } from "@prisma/client";

const mocks = vi.hoisted(() => ({ findMany: vi.fn() }));

vi.mock("@/src/lib/db/client", () => ({
  prisma: { researchSource: { findMany: mocks.findMany } },
}));

import {
  CARD_TEXT_MAX_LENGTH,
  MAX_CARD_FINDINGS,
  MAX_CARD_LIMITATIONS,
  MAX_SYNTHESIS_SOURCES,
} from "@/src/features/research/domain/limits";
import { STUDY_MATERIAL_RULE } from "@/src/lib/ai/prompt/study-material";
import { truncateGrounding } from "@/src/lib/ai/grounding/fallback";
import {
  buildResearchChatContext,
  countChatSources,
  NOT_SENT_HEADER,
} from "@/src/features/research/server/research-chat";

const TOPICS = [
  "sleep duration",
  "teacher workload",
  "screen time",
  "school lunches",
  "class size",
  "peer tutoring",
  "homework load",
  "reading habits",
  "campus noise",
  "bullying rates",
  "library hours",
  "exam anxiety",
];

function row(i: number) {
  return {
    id: `s${i}`,
    title: `Study of ${TOPICS[i]} number ${i}`,
    authors: [{ family: `Author${i}`, given: "A" }],
    year: 2010 + i,
    publication: "J",
    access: ResearchSourceAccess.FULL_TEXT,
    state: ResearchSourceState.READ,
    position: i,
    sourceCard: {
      objective: `Whether ${TOPICS[i]} matters.`,
      method: { design: "", sample: "", instrument: "", setting: "", yearOfData: "" },
      findings: [{ id: `f${i}`, claim: `${TOPICS[i]} finding`, pageRef: "p. 1" }],
      limitations: [],
      relevanceToQuestion: "",
    },
  };
}

const rows = Array.from({ length: 12 }, (_, i) => row(i));

beforeEach(() => {
  mocks.findMany.mockReset();
  mocks.findMany.mockResolvedValue(rows);
});

describe("buildResearchChatContext", () => {
  it("sends only the named papers and lists the rest", async () => {
    const all = await buildResearchChatContext("u", "p", "T");
    const ctx = await buildResearchChatContext("u", "p", "T", {
      question: "Explain Author3 2013 and Author5 2015",
    });

    expect(mocks.findMany).toHaveBeenCalledTimes(2);
    expect(ctx!.selection.mode).toBe("subset");
    expect(ctx!.sourceIds).toEqual(["s3", "s5"]);
    expect(ctx!.sourceCount).toBe(2);
    expect(ctx!.availableCount).toBe(12);
    expect(ctx!.notSent).toHaveLength(10);

    const text = ctx!.document.extractedText;
    // Ahead of the papers' own text, with the app's other rules.
    expect(ctx!.document.hasOwnRules).toBe(true);
    expect(text.indexOf(STUDY_MATERIAL_RULE)).toBeGreaterThanOrEqual(0);
    expect(text.indexOf(STUDY_MATERIAL_RULE)).toBeLessThan(text.indexOf("=== [S1] ==="));

    expect(text).toContain("The 2 sources:");
    expect(text).toContain("=== [S1] ===");
    expect(text).not.toContain("=== [S3] ===");
    expect(text).toContain(NOT_SENT_HEADER);
    // A paper that missed selection is in the list, by label.
    expect(text).toContain(ctx!.notSent[0].label);
    expect(ctx!.notSent[0]).toEqual({
      id: "s0",
      label: "Author0 2010 · Study of sleep duration number 0",
      cite: "(Author0 2010)",
    });

    // Each kept card is the all-papers card, byte for byte, but for the paper's
    // number in its finding labels.
    const cardOf = (c: typeof all, id: string) =>
      c!.document.extractedText
        .split(/=== \[S\d+\] ===\n/)
        .find((part) => part.includes(`Title: ${rows.find((r) => r.id === id)!.title}`))!
        .split("\n\n")[0]
        .replace(/^\[S\d+\./gm, "[S#.");

    expect(cardOf(ctx, "s3")).toBe(cardOf(all, "s3"));
    expect(text).toContain("\n[S1.1] school lunches finding");
    expect(all!.document.extractedText).toContain("\n[S4.1] school lunches finding");
    expect(ctx!.findingIdsBySource).toEqual({ s3: ["f3"], s5: ["f5"] });
  });

  it("names each paper's authors right under its header, the same for subset and all", async () => {
    mocks.findMany.mockResolvedValue([
      { ...row(0), authors: [{ family: "Morgan", given: "A" }, { family: "De Leon", given: "B" }] },
      { ...row(1), authors: [] },
      ...rows.slice(2),
    ]);
    const all = await buildResearchChatContext("u", "p", "T");
    const sub = await buildResearchChatContext("u", "p", "T", { question: "Explain Morgan 2010" });

    for (const ctx of [all, sub]) {
      expect(ctx!.document.extractedText).toContain(
        "=== [S1] ===\nAuthors: Morgan and De Leon\nTitle: Study of sleep duration number 0",
      );
    }
    expect(all!.document.extractedText).toContain("=== [S2] ===\nTitle: Study of teacher workload");
    expect(all!.document.extractedText).toContain("\n[S2.1] teacher workload finding (p. 1)");
  });

  it("replaces the old not-in-this-list rule with the new one", async () => {
    const ctx = await buildResearchChatContext("u", "p", "T", { question: "Explain Author3 2013" });
    const text = ctx!.document.extractedText;

    expect(text).not.toContain("not in this list");
    expect(text).toContain(
      "A paper in neither list is not in this project: say so and offer to add it. A paper in the 'Also in this project' list is in the project but its notes weren't included: say so and suggest Ask again using all. Never describe a paper from memory or cite one that isn't in the notes.",
    );
  });

  it("sends all, with no list, for all: true", async () => {
    const ctx = await buildResearchChatContext("u", "p", "T", {
      question: "Explain Author3 2013",
      all: true,
    });

    expect(ctx!.sourceCount).toBe(12);
    expect(ctx!.selection).toMatchObject({ mode: "all", reason: "whole-project" });
    expect(ctx!.notSent).toEqual([]);
    expect(ctx!.document.extractedText).not.toContain(NOT_SENT_HEADER);
  });

  it("sends all with no options, as before", async () => {
    const ctx = await buildResearchChatContext("u", "p", "T");

    expect(ctx!.sourceCount).toBe(12);
    expect(ctx!.availableCount).toBe(12);
    expect(ctx!.document.extractedText).not.toContain(NOT_SENT_HEADER);
  });

  it("keeps the largest pack, every card cut to fit and labelled, inside the limit on document text", async () => {
    const long = (label: string) => `${label} ${"x".repeat(CARD_TEXT_MAX_LENGTH)}`.slice(0, CARD_TEXT_MAX_LENGTH);
    mocks.findMany.mockResolvedValue(Array.from({ length: MAX_SYNTHESIS_SOURCES }, (_, i) => ({
      ...row(0),
      id: `s${i}`,
      position: i,
      authors: Array.from({ length: 3 }, () => ({ family: "F".repeat(60), given: "A" })),
      sourceCard: {
        ...row(0).sourceCard,
        objective: long("Objective"),
        findings: Array.from({ length: MAX_CARD_FINDINGS }, (_, n) => ({ id: `f${n}`, claim: `Finding ${n + 1}`, pageRef: "p. 1" })),
        limitations: Array.from({ length: MAX_CARD_LIMITATIONS }, () => long("Limitation")),
      },
    })));
    const text = (await buildResearchChatContext("u", "p", "T"))!.document.extractedText;

    expect(text).toContain(`\n[S${MAX_SYNTHESIS_SOURCES}.${MAX_CARD_FINDINGS}] Finding ${MAX_CARD_FINDINGS} (p. 1)`);
    expect(text.match(/\[This card was truncated to fit the pack\.\]/g)).toHaveLength(MAX_SYNTHESIS_SOURCES);
    expect(truncateGrounding(text)).toBe(text);
  });

  it("is null with nothing readable", async () => {
    mocks.findMany.mockResolvedValue([]);

    expect(await buildResearchChatContext("u", "p", "T")).toBeNull();
  });
});

describe("countChatSources", () => {
  it("is the all-papers pack size", async () => {
    expect(await countChatSources("u", "p")).toBe(12);
  });
});
