import { beforeEach, describe, expect, it, vi } from "vitest";

// R5-6: server/critique.ts. Critique reads what the student wrote and reports
// on it — and NEVER writes (grounding-and-citations.md §7). That is held
// structurally here, not by convention:
//
// - It never touches the database. `prisma` below throws on any access at all,
//   so a critique that read or wrote a row could not complete.
// - Its report cannot be written. The one writer of section text refuses it,
//   and it shares no field with the columns a write could reach.
// - Every finding is about the student's own words: a quote must be a span of
//   their text, so model-authored prose cannot pose as theirs; every note
//   passes rule 5 and closure like any generated string.
// - The citation half is R5-5's `classifySectionCitations` and
//   `findBareCitations`, deterministic and without a model: an unresolved
//   `[@id]` and a named source in the student's prose are reports, not errors.

const mocks = vi.hoisted(() => ({
  isGeminiConfigured: vi.fn(),
  generateGeminiResearchJson: vi.fn(),
}));

vi.mock("@/src/lib/db/client", () => ({
  prisma: new Proxy(
    {},
    {
      get(_target, property) {
        throw new Error(`critique touched the database: prisma.${String(property)}`);
      },
    },
  ),
}));
vi.mock("@/src/lib/ai/providers/index", () => ({
  completeStructured: vi.fn(),
  getGroqProvider: () => null,
  getOpenRouterProvider: () => null,
}));
vi.mock("@/src/lib/ai/gemini/client", () => ({
  isGeminiConfigured: mocks.isGeminiConfigured,
  geminiResearchModel: "gemini-test",
}));
vi.mock("@/src/lib/ai/gemini/research", () => ({
  generateGeminiResearchJson: mocks.generateGeminiResearchJson,
}));

import {
  buildCritiquePrompt,
  runSectionCritique,
  validateCritiqueResponse,
  type CritiqueInput,
} from "@/src/features/research/server/critique";
import {
  BareCitationError,
  buildSourcePack,
} from "@/src/features/research/server/citation-validation";
import { writeGeneratedProse } from "@/src/features/research/server/section-draft";
import { withGeminiLimit } from "@/src/features/usage/server/gemini-limit";
import type { GeneratedProse } from "@/src/features/research/server/drafting";

// The section's sources are s1 and s2. The project also has s3, which this
// section does not have assigned.
const packed = [
  { index: 1, id: "s1", title: "Paper one", text: "Findings:\n- Screen time predicts lower attention." },
  { index: 2, id: "s2", title: "Paper two", text: "Findings:\n- Sleep mediates the effect." },
];

const STUDENT_TEXT = [
  "Screen time harms attention [@s1]. Adolescents are affected most.",
  "",
  "It might perhaps be that sleep matters [@s3]. As Smith (2019) argued, effects vary [@gone].",
].join("\n");

const input: CritiqueInput = {
  section: { title: "Introduction", slot: "introduction", wordTarget: 1200, brief: null },
  sectionPack: {
    packed,
    excluded: [],
    pack: buildSourcePack(packed),
    rows: [],
    sourceIds: ["s1", "s2"],
    assignedCount: 2,
  },
  studentText: STUDENT_TEXT,
  projectSourceIds: new Set(["s1", "s2", "s3"]),
  researchQuestion: "How does screen time relate to attention?",
  field: null,
  level: "UNDERGRADUATE",
  paperType: "THESIS",
};

const finding = (overrides: Record<string, unknown>) => ({
  kind: "hedging",
  paragraph: 2,
  quote: "It might perhaps be that sleep matters.",
  note: "Two qualifiers in a row weaken the point.",
  ...overrides,
});

beforeEach(() => {
  mocks.isGeminiConfigured.mockReturnValue(true);
});

describe("validating a critique", () => {
  it("keeps a finding about the student's own words", () => {
    const result = validateCritiqueResponse({ findings: [finding({})] }, input);

    expect(result?.findings).toEqual([
      {
        kind: "hedging",
        paragraph: 2,
        quote: "It might perhaps be that sleep matters.",
        note: "Two qualifiers in a row weaken the point.",
      },
    ]);
  });

  it("drops a finding whose quote the student did not write", () => {
    const result = validateCritiqueResponse(
      { findings: [finding({ quote: "Screen time destroys adolescent attention spans." })] },
      input,
    );

    expect(result?.findings).toEqual([]);
  });

  it("drops a finding of a kind critique does not report", () => {
    const result = validateCritiqueResponse(
      { findings: [finding({ kind: "rewrite", note: "Better: sleep matters." })] },
      input,
    );

    expect(result?.findings).toEqual([]);
  });

  it("refuses a note that names a source (§8 rule 5)", () => {
    expect(() =>
      validateCritiqueResponse(
        { findings: [finding({ note: "Jones (2020) disagrees with this." })] },
        input,
      ),
    ).toThrow(BareCitationError);
  });

  it("closes a note's citations over the section pack, by stable id", () => {
    const result = validateCritiqueResponse(
      {
        findings: [
          finding({
            kind: "citation-mismatch",
            paragraph: 1,
            quote: "Screen time harms attention.",
            note: "[S1] reports a correlation, not harm; compare [S2] and [S9] and [@forged].",
          }),
        ],
      },
      input,
    );

    expect(result?.findings[0].note).toBe(
      "[@s1] reports a correlation, not harm; compare [@s2] and and.",
    );
  });

  it("drops a paragraph number that is not in the text", () => {
    const result = validateCritiqueResponse({ findings: [finding({ paragraph: 7 })] }, input);

    expect(result?.findings[0].paragraph).toBeNull();
  });

  it("accepts that there is nothing to report", () => {
    expect(validateCritiqueResponse({ findings: [] }, input)).toEqual({ findings: [] });
  });
});

describe("what the model is shown", () => {
  it("never a stable id: section sources become [Sn], others a placeholder", () => {
    const prompt = buildCritiquePrompt(input, { strict: false });

    expect(prompt).not.toContain("[@");
    expect(prompt).toContain("Screen time harms attention [S1].");
  });
});

describe("running a critique", () => {
  it("reports citation problems without the model, from R5-5's checks", async () => {
    mocks.generateGeminiResearchJson.mockResolvedValueOnce({ findings: [] });

    const report = await runSectionCritique(input);

    expect(report.findings.map(({ kind, quote, paragraph }) => ({ kind, quote, paragraph }))).toEqual([
      { kind: "unchecked-citation", quote: "[@s3]", paragraph: 2 },
      { kind: "named-source", quote: "Smith (2019)", paragraph: 2 },
      { kind: "unresolved-citation", quote: "[@gone]", paragraph: 2 },
    ]);
  });

  it("never touches the database", async () => {
    mocks.generateGeminiResearchJson.mockResolvedValueOnce({ findings: [finding({})] });

    await expect(runSectionCritique(input)).resolves.toMatchObject({ kind: "critique" });
  });

  it("retries once on the stricter prompt after a note that names a source", async () => {
    mocks.generateGeminiResearchJson
      .mockResolvedValueOnce({ findings: [finding({ note: "See Lee (2018)." })] })
      .mockResolvedValueOnce({ findings: [finding({})] });

    const report = await runSectionCritique(input);

    expect(mocks.generateGeminiResearchJson).toHaveBeenCalledTimes(2);
    expect(mocks.generateGeminiResearchJson.mock.calls[1][0].prompt).toMatch(/^IMPORTANT/);
    expect(report.findings.some((entry) => entry.kind === "hedging")).toBe(true);
  });
});

describe("a critique report has no path into the section", () => {
  it("is refused by the one writer of section text", async () => {
    mocks.generateGeminiResearchJson.mockResolvedValueOnce({ findings: [finding({})] });
    const report = await runSectionCritique(input);

    await expect(
      writeGeneratedProse("u1", "p1", "sec1", report as unknown as GeneratedProse),
    ).rejects.toThrow();
  });

  it("carries no field a write to the section could take", async () => {
    mocks.generateGeminiResearchJson.mockResolvedValueOnce({ findings: [finding({})] });
    const report = await runSectionCritique(input);

    const columns = [
      "studentContent",
      "aiContent",
      "assistMode",
      "aiContentMode",
      "aiFirstUsedAt",
      "aiStrongestMode",
      "aiPackSourceIds",
    ];
    const keys = [
      ...Object.keys(report),
      ...report.findings.flatMap((entry) => Object.keys(entry)),
    ];

    expect(keys.filter((key) => columns.includes(key))).toEqual([]);
    expect(Object.isFrozen(report)).toBe(true);
  });
});

it("refuses a critique at the day's Gemini limit when nothing else is configured", async () => {
  const run = withGeminiLimit(async () => { throw new Error("limit"); }, () => runSectionCritique(input));

  await expect(run).rejects.toThrow("limit");
  expect(mocks.generateGeminiResearchJson).not.toHaveBeenCalled();
});
