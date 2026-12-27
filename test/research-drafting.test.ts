import { beforeEach, describe, expect, it, vi } from "vitest";

// R5-4: server/drafting.ts — one section, its assigned sources, and three
// modes. What is tested is what has to hold whatever the model does:
//
// - Citations close over the *section's* pack. A marker past the end of it is
//   removed, the same way the brief path removes one.
// - §8 rule 5 reaches every string a student will read, plan items included
//   (grounding-and-citations.md §8a, trap 1).
// - Coach output is ADVICE: it goes through the #107 contract, is retried
//   once on the stricter prompt, and a point that still decides for the
//   student is dropped.
// - Only prose this module issued can be written to a section. A Coach turn,
//   or an object built to look like prose, is not writable output.

const mocks = vi.hoisted(() => ({
  completeStructured: vi.fn(),
  getGroqProvider: vi.fn(),
  getOpenRouterProvider: vi.fn(),
  isGeminiConfigured: vi.fn(),
  generateGeminiResearchJson: vi.fn(),
}));

vi.mock("@/src/lib/db/client", () => ({ prisma: {} }));
vi.mock("@/src/lib/ai/providers/index", () => ({
  completeStructured: mocks.completeStructured,
  getGroqProvider: mocks.getGroqProvider,
  getOpenRouterProvider: mocks.getOpenRouterProvider,
}));
vi.mock("@/src/lib/ai/gemini/client", () => ({
  isGeminiConfigured: mocks.isGeminiConfigured,
  geminiResearchModel: "gemini-test",
}));
vi.mock("@/src/lib/ai/gemini/research", () => ({
  generateGeminiResearchJson: mocks.generateGeminiResearchJson,
}));

import {
  buildCoachPrompt,
  buildProsePrompt,
  proseRequestSize,
  isGeneratedProse,
  runSectionCoach,
  runSectionProse,
  validateCoachResponse,
  validateProseResponse,
  type CoachInput,
  type ProseDraftInput,
} from "@/src/features/research/server/drafting";
import {
  BareCitationError,
  buildSourcePack,
} from "@/src/features/research/server/citation-validation";
import { withGeminiLimit } from "@/src/features/usage/server/gemini-limit";
import type { SectionPackResult } from "@/src/features/research/server/source-pack";

// The section has two sources. The project has more — but those were never
// numbered for this run, so the model can only reach them by inventing a
// number past the end of this pack.
const packed = [
  { index: 1, id: "s1", title: "Paper one", text: "Findings:\n- A relates to B." },
  { index: 2, id: "s2", title: "Paper two", text: "Findings:\n- C relates to D." },
];

const sectionPack: SectionPackResult = {
  packed,
  excluded: [],
  pack: buildSourcePack(packed),
  rows: [],
  sourceIds: ["s1", "s2"],
  assignedCount: 2,
};

const proseInput: ProseDraftInput = {
  section: {
    title: "Introduction",
    slot: "introduction",
    wordTarget: 1200,
    brief: null,
  },
  sectionPack,
  researchQuestion: "How does screen time relate to attention?",
  field: "Education",
  level: "UNDERGRADUATE",
  paperType: "THESIS",
};

const coachInput: CoachInput = {
  ...proseInput,
  studentText: "Screen time is bad for attention.",
};

describe("validating a draft", () => {
  it("keeps a marker for a section source and removes one past the section's pack", () => {
    const prose = validateProseResponse(
      { paragraphs: [{ text: "A relates to B [S1], and E relates to F [S3]." }] },
      "DRAFT",
      sectionPack,
    );

    expect(prose?.text).toBe("A relates to B [@s1], and E relates to F.");
  });

  it("records the section pack's order, which its markers resolve against", () => {
    const prose = validateProseResponse(
      { paragraphs: [{ text: "C relates to D [S2]." }] },
      "DRAFT",
      sectionPack,
    );

    expect(prose?.packSourceIds).toEqual(["s1", "s2"]);
  });

  it("joins paragraphs, and skips one that is empty", () => {
    const prose = validateProseResponse(
      { paragraphs: [{ text: "First." }, { text: "  " }, { text: "Second." }] },
      "DRAFT",
      sectionPack,
    );

    expect(prose?.text).toBe("First.\n\nSecond.");
  });

  it("refuses a draft that names a source instead of selecting one", () => {
    expect(() =>
      validateProseResponse(
        { paragraphs: [{ text: "As Smith (2019) shows, A relates to B." }] },
        "DRAFT",
        sectionPack,
      ),
    ).toThrow(BareCitationError);
  });

  it("returns nothing usable for an empty or malformed answer", () => {
    expect(validateProseResponse({ paragraphs: [] }, "DRAFT", sectionPack)).toBeNull();
    expect(validateProseResponse("prose", "DRAFT", sectionPack)).toBeNull();
  });
});

describe("validating a structure", () => {
  const structure = (plan: string[]) => ({
    paragraphs: [{ topicSentence: "Attention is contested [S1].", plan }],
  });

  it("validates every plan item, not only the topic sentence", () => {
    expect(() =>
      validateProseResponse(
        structure(["Contrast with Reyes (2021)."]),
        "STRUCTURE",
        sectionPack,
      ),
    ).toThrow(BareCitationError);
  });

  it("removes a plan item's marker past the section's pack", () => {
    const prose = validateProseResponse(
      structure(["Bring in the second measure [S2] and the third [S4]."]),
      "STRUCTURE",
      sectionPack,
    );

    expect(prose?.text).toContain("Bring in the second measure [@s2] and the third.");
    expect(prose?.text).toContain("Attention is contested [@s1].");
  });
});

describe("validating Coach guidance", () => {
  const point = (decision: string, considerations: string[]) => ({
    decision,
    considerations,
    justifyAgainst: "A reader who doubts the measure.",
  });

  it("keeps a point that advises", () => {
    const result = validateCoachResponse(
      {
        points: [
          point("Which measure of attention can you defend?", [
            "Weigh how [S1] measured attention against [S2].",
          ]),
        ],
      },
      sectionPack,
      { dropRejected: false },
    );

    expect(result?.points).toHaveLength(1);
    expect(result?.rejected).toBe(0);
  });

  it("reports a point that decides for the student, so the caller can retry", () => {
    const result = validateCoachResponse(
      { points: [point("Which design?", ["Your study will use a survey of 200 students."])] },
      sectionPack,
      { dropRejected: false },
    );

    expect(result?.rejected).toBe(1);
  });

  it("reports a point whose decision is not a question", () => {
    const result = validateCoachResponse(
      { points: [point("Use a survey.", ["Weigh the response rate."])] },
      sectionPack,
      { dropRejected: false },
    );

    expect(result?.rejected).toBe(1);
  });

  it("reports a point that skipped its question altogether", () => {
    // Layer 1 of the #107 contract is the question. A fresh point with advice
    // and no decision has skipped the enforced half, and would render as a
    // decision panel with nothing to decide (#112 review, P2).
    const result = validateCoachResponse(
      { points: [point("", ["Weigh the response rate."])] },
      sectionPack,
      { dropRejected: false },
    );

    expect(result?.points).toEqual([]);
    expect(result?.rejected).toBe(1);
  });

  it("drops a deciding point on the second pass and keeps the rest", () => {
    const result = validateCoachResponse(
      {
        points: [
          point("Which design?", ["The study will be correlational."]),
          point("Which measure can you defend?", ["Weigh [S1] against [S2]."]),
        ],
      },
      sectionPack,
      { dropRejected: true },
    );

    expect(result?.points.map((entry) => entry.decision)).toEqual([
      "Which measure can you defend?",
    ]);
  });

  it("puts Coach text through the citation validator too", () => {
    expect(() =>
      validateCoachResponse(
        { points: [point("Which measure?", ["Compare with Lee (2020)."])] },
        sectionPack,
        { dropRejected: false },
      ),
    ).toThrow(BareCitationError);

    const result = validateCoachResponse(
      { points: [point("Which measure?", ["Weigh [S1] against [S5]."])] },
      sectionPack,
      { dropRejected: false },
    );

    expect(result?.points[0].considerations).toEqual(["Weigh [@s1] against."]);
  });
});

describe("running a generation", () => {
  beforeEach(() => {
    mocks.isGeminiConfigured.mockReturnValue(true);
    mocks.getGroqProvider.mockReturnValue(null);
    mocks.getOpenRouterProvider.mockReturnValue(null);
  });

  it("issues prose that can be written, and nothing else is", async () => {
    mocks.generateGeminiResearchJson.mockResolvedValueOnce({
      paragraphs: [{ text: "A relates to B [S1]." }],
    });

    const prose = await runSectionProse(proseInput, "DRAFT");

    expect(isGeneratedProse(prose)).toBe(true);
    expect(isGeneratedProse({ ...prose })).toBe(false);
    expect(
      isGeneratedProse({
        kind: "prose",
        mode: "DRAFT",
        text: "Forged.",
        packSourceIds: [],
        provider: "GEMINI",
        model: "gemini-test",
      }),
    ).toBe(false);
  });

  it("names the model Google says answered, the last one after a retry", async () => {
    const models = ["gemini-first", "gemini-3.5-flash-lite"];
    const texts = ["Smith (2019) found A.", "A relates to B [S1]."];
    mocks.generateGeminiResearchJson.mockImplementation(async ({ onAnswer }) => {
      onAnswer?.(models.shift()!);
      return { paragraphs: [{ text: texts.shift() }] };
    });
    expect(await runSectionProse(proseInput, "DRAFT")).toMatchObject({ provider: "GEMINI", model: "gemini-3.5-flash-lite" });
  });

  it("retries once on the stricter prompt after a named citation", async () => {
    mocks.generateGeminiResearchJson
      .mockResolvedValueOnce({ paragraphs: [{ text: "Smith (2019) found A." }] })
      .mockResolvedValueOnce({ paragraphs: [{ text: "A relates to B [S1]." }] });

    const prose = await runSectionProse(proseInput, "DRAFT");

    expect(prose.text).toBe("A relates to B [@s1].");
    expect(mocks.generateGeminiResearchJson).toHaveBeenCalledTimes(2);
    expect(mocks.generateGeminiResearchJson.mock.calls[1][0].prompt).toMatch(
      /^IMPORTANT/,
    );
  });

  it("fails honestly when the retry names a source as well", async () => {
    mocks.generateGeminiResearchJson.mockResolvedValue({
      paragraphs: [{ text: "Smith (2019) found A." }],
    });

    await expect(runSectionProse(proseInput, "DRAFT")).rejects.toBeInstanceOf(
      BareCitationError,
    );
  });

  it("issues Coach guidance that is not writable prose", async () => {
    mocks.generateGeminiResearchJson.mockResolvedValueOnce({
      points: [
        {
          decision: "Which claim in your paragraph needs a source?",
          considerations: ["Weigh whether [S1] supports it."],
          justifyAgainst: "A reader asking where it comes from.",
        },
      ],
    });

    const turn = await runSectionCoach(coachInput);

    expect(turn.points).toHaveLength(1);
    expect(isGeneratedProse(turn)).toBe(false);
  });

  it("retries Coach once when it decides, then drops what still does", async () => {
    const deciding = {
      decision: "Which design?",
      considerations: ["The study will be correlational."],
      justifyAgainst: "A reader expecting causation.",
    };
    const advising = {
      decision: "Which claim needs a source?",
      considerations: ["Weigh whether [S1] supports it."],
      justifyAgainst: "A reader asking where it comes from.",
    };

    mocks.generateGeminiResearchJson
      .mockResolvedValueOnce({ points: [deciding, advising] })
      .mockResolvedValueOnce({ points: [deciding, advising] });

    const turn = await runSectionCoach(coachInput);

    expect(mocks.generateGeminiResearchJson).toHaveBeenCalledTimes(2);
    expect(turn.points.map((entry) => entry.decision)).toEqual([
      "Which claim needs a source?",
    ]);
  });

  it("fails honestly when no Coach point survives", async () => {
    mocks.generateGeminiResearchJson.mockResolvedValue({
      points: [
        {
          decision: "Which design?",
          considerations: ["The study will be correlational."],
          justifyAgainst: "A reader expecting causation.",
        },
      ],
    });

    await expect(runSectionCoach(coachInput)).rejects.toThrow(/Coach/);
  });
});

// Piece 2a: a part drafts as a part of its chapter, with the chapter's brief
// as context when it has none of its own.
describe("describing a part to the model", () => {
  const chapterBrief = {
    purpose: "Set out the problem.", avoid: "Methods.", argument: "The problem is worth studying.",
    literaturePoints: [], methodology: null, generic: true, genericReason: "no-synthesis" as const,
    scope: "project" as const, packSourceIds: [],
  };
  const part = (title: string, slot: string, extra: Partial<ProseDraftInput["section"]> = {}): ProseDraftInput => ({
    ...proseInput,
    section: { title, slot, wordTarget: 300, brief: null, chapter: { title: "The Problem and Its Setting", slot: "introduction" }, ...extra },
  });

  it("a part with no brief drafts with its chapter's brief", () => {
    const lines = buildProsePrompt(part("Significance of the Study", "significance", {
      brief: chapterBrief, briefFromChapter: true,
      guide: { purpose: "Explain who benefits.", avoid: "Benefits that fit any study." },
    }), "DRAFT", { strict: false });

    expect(lines).toContain('The part: "Significance of the Study" in chapter "The Problem and Its Setting", about 300 words.');
    expect(lines).toContain("What this part must accomplish: Explain who benefits.");
    expect(lines).toContain("What the chapter must accomplish: Set out the problem.");
    expect(lines).toContain("The argument the chapter has to land: The problem is worth studying.");
    expect(lines).not.toContain("What this section must accomplish");
  });

  it("a Chapter opening is described as the opening of its chapter", () => {
    const lines = buildCoachPrompt({ ...part("Chapter opening", "opening"), studentText: "" }, { strict: false });

    expect(lines).toContain('The opening of chapter "The Problem and Its Setting", about 300 words.');
    expect(lines).not.toContain("Chapter opening");
  });

  it("describes a section with no chapter exactly as before", () => {
    expect(buildProsePrompt(proseInput, "DRAFT", { strict: false }))
      .toContain('The section: "Introduction" (introduction), about 1200 words.');
  });
});

describe("a part's format and Question-phase answers in the prompt (piece 2b)", () => {
  const significance = (extra: Partial<ProseDraftInput["section"]> = {}): ProseDraftInput => ({
    ...proseInput,
    section: {
      title: "Significance of the Study", slot: "significance", wordTarget: 300, brief: null,
      chapter: { title: "The Problem and Its Setting", slot: "introduction" },
      format: { key: "per-beneficiary", label: "Per beneficiary", instruction: "One paragraph per group.", needsBeneficiaries: true },
      beneficiaries: ["Students", "Teachers"],
      ...extra,
    },
  });

  it("puts the format and beneficiaries in the prompt, right after the part's line", () => {
    const prompt = buildProsePrompt(significance(), "DRAFT", { strict: false });
    const lines = prompt.split("\n");
    const at = lines.indexOf('The part: "Significance of the Study" in chapter "The Problem and Its Setting", about 300 words.');

    expect(lines[at + 1]).toBe("Format: Per beneficiary. One paragraph per group.");
    expect(lines[at + 2]).toBe("Beneficiaries to cover, one paragraph each: Students, Teachers.");
  });

  it("gives Structure and Coach the same lines", () => {
    expect(buildProsePrompt(significance(), "STRUCTURE", { strict: true })).toContain("Format: Per beneficiary. One paragraph per group.");
    const coach = buildCoachPrompt({ ...significance(), studentText: "" }, { strict: false });
    expect(coach).toContain("Format: Per beneficiary. One paragraph per group.");
    expect(coach).toContain("Beneficiaries to cover, one paragraph each: Students, Teachers.");
  });

  it("names no beneficiaries for a format that does not need them", () => {
    const prompt = buildProsePrompt(significance({
      format: { key: "paragraphs", label: "Paragraphs", instruction: "Explain it in paragraphs." }, beneficiaries: ["Students"],
    }), "DRAFT", { strict: false });

    expect(prompt).toContain("Format: Paragraphs. Explain it in paragraphs.");
    expect(prompt).not.toContain("Beneficiaries to cover");
  });

  it("adds the Question-phase lines after the format", () => {
    const prompt = buildProsePrompt({
      ...proseInput,
      section: {
        title: "Statement of the Problem", slot: "problem-statement", wordTarget: 200, brief: null,
        chapter: { title: "The Problem and Its Setting", slot: "introduction" },
        format: { key: "general-specific", label: "General problem + numbered specific questions", instruction: "State it, then list them." },
        questionLines: ["The student's specific questions (from their Question phase): 1. How long?"],
      },
    }, "DRAFT", { strict: false });
    const lines = prompt.split("\n");

    expect(lines.indexOf("The student's specific questions (from their Question phase): 1. How long?"))
      .toBe(lines.indexOf("Format: General problem + numbered specific questions. State it, then list them.") + 1);
  });

  it("prices the added lines: a part with a format costs at least as much to send", () => {
    const plain = proseRequestSize(significance({ format: null, beneficiaries: [] }), "DRAFT").promptChars;
    const shaped = proseRequestSize(significance(), "DRAFT").promptChars;

    expect(shaped).toBeGreaterThan(plain);
  });
});

describe("the Conceptual Framework diagram (piece 2b)", () => {
  const framework = (diagram: "ipo" | "variables" = "ipo"): ProseDraftInput => ({
    ...proseInput,
    section: {
      title: "Conceptual Framework", slot: "conceptual-framework", wordTarget: 300, brief: null,
      chapter: { title: "The Problem and Its Setting", slot: "introduction" },
      format: diagram === "ipo"
        ? { key: "ipo", label: "Input–Process–Output paradigm", instruction: "Explain it as IPO.", diagram: "ipo" }
        : { key: "variables", label: "Variables (independent → dependent)", instruction: "Explain the variables.", diagram: "variables" },
    },
  });

  it("asks for the diagram with Structure and Draft, in the format's shape", () => {
    for (const mode of ["STRUCTURE", "DRAFT"] as const) {
      const prompt = buildProsePrompt(framework(), mode, { strict: false });
      expect(prompt).toContain('Also return "diagram": {"kind":"ipo","input":[…],"process":[…],"output":[…]}');
      expect(prompt).toContain("Diagram labels are short noun phrases, no citations, and use the student's variables when given.");
    }
    expect(buildProsePrompt(framework("variables"), "DRAFT", { strict: false }))
      .toContain('Also return "diagram": {"kind":"variables","independent":[…],"dependent":[…],"moderating":[…]}');
  });

  it("asks for no diagram from any other part", () => {
    expect(buildProsePrompt(proseInput, "DRAFT", { strict: false })).not.toContain('"diagram"');
  });

  it("reads the diagram alongside the prose, without the markers", () => {
    const validated = validateProseResponse({
      paragraphs: [{ text: "Screen time feeds attention [S1]." }],
      diagram: { kind: "ipo", input: ["Screen time [S1]"], process: ["Survey"], output: ["Attention scores"] },
    }, "DRAFT", proseInput.sectionPack, "ipo");

    expect(validated?.diagram).toEqual({ kind: "ipo", input: ["Screen time"], process: ["Survey"], output: ["Attention scores"] });
  });

  it("keeps the prose when the diagram is broken, and drops only the diagram", () => {
    const validated = validateProseResponse({
      paragraphs: [{ text: "Screen time feeds attention [S1]." }],
      diagram: { kind: "ipo", input: ["Screen time"], process: [] },
    }, "DRAFT", proseInput.sectionPack, "ipo");

    expect(validated?.text).toContain("Screen time feeds attention");
    expect(validated?.diagram).toBeNull();
  });

  it("issues the diagram with the prose from a run", async () => {
    mocks.generateGeminiResearchJson.mockResolvedValueOnce({
      paragraphs: [{ topicSentence: "Inputs shape attention [S1].", plan: ["Then process."] }],
      diagram: { kind: "ipo", input: ["Screen time"], process: ["Survey"], output: ["Scores"] },
    });
    const prose = await runSectionProse(framework(), "STRUCTURE");

    expect(prose.diagram).toEqual({ kind: "ipo", input: ["Screen time"], process: ["Survey"], output: ["Scores"] });
  });
});

describe("when the day's Gemini requests are used up", () => {
  it("goes to Groq without trying Gemini", async () => {
    mocks.isGeminiConfigured.mockReturnValue(true);
    mocks.getGroqProvider.mockReturnValue({ id: "GROQ", label: "Groq", endpoint: "https://example.invalid", structuredModel: "groq-test" });
    mocks.completeStructured.mockResolvedValue({ paragraphs: [{ text: "A relates to B [S1]." }] });

    const run = await withGeminiLimit(async () => { throw new Error("limit"); }, () => runSectionProse(proseInput, "DRAFT"));

    expect(run).toMatchObject({ provider: "GROQ" });
    expect(mocks.generateGeminiResearchJson).not.toHaveBeenCalled();
  });
});
