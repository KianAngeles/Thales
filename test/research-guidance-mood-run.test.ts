import { beforeEach, describe, expect, it, vi } from "vitest";

// What a generation does when the model decides for the student — issue #107.
//
// The policy, and the reason for each half:
//
//  1. **One retry, with the stricter preamble.** A response in the wrong mood
//     is a prompt problem rather than a provider problem, so the same chain is
//     asked more firmly rather than rotated — the same reasoning the citation
//     rule already uses. It costs a second call, which is real money; the
//     alternative is shipping a student their methodology decisions.
//  2. **A drop, not a store, on the second failure.** The guidance goes; the
//     rest of the brief stays. `testing.md` §6b: a missing line of advice
//     costs the student less than a decision made for them under a badge
//     saying it is not one.
//
// The fixtures are #107's real runs.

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
  buildOutlinePrompt,
  runOutlineBriefs,
  validateBriefs,
  type BriefTarget,
} from "@/src/features/research/server/outline";
import { buildSourcePack } from "@/src/features/research/server/citation-validation";

const groq = {
  id: "GROQ",
  label: "Groq",
  endpoint: "https://example.invalid",
  structuredModel: "groq-test",
  maxRequestTokens: 8_000,
};

const packed = [
  { index: 1, id: "s1", title: "Paper one", text: "Findings:\n- A relates to B." },
];
const pack = buildSourcePack(packed);

const targets: BriefTarget[] = [
  {
    id: "sec1",
    slot: "methodology",
    title: "Research Methodology",
    order: 0,
    purpose: "Justify the design and describe the respondents.",
    avoid: "Presenting findings.",
  },
];

const input = {
  sections: targets,
  packed,
  pack,
  researchQuestion: "How does screen time relate to attention?",
  field: "Education",
  level: "UNDERGRADUATE",
  paperType: "THESIS",
  synthesisDigest: "Theme: Measurement\n  - Instruments differ. [S1]",
};

/** Issue #107, Run 1 — the model deciding the student's methodology. */
function decidingAnswer() {
  return {
    sections: [
      {
        slot: "methodology",
        argument: "Justify a design that can separate the two effects.",
        literaturePoints: [],
        methodology: {
          design: {
            decision: "Which design fits the question?",
            considerations: [
              "The study design will be correlational, examining the relationship between screen time and attention scores.",
            ],
            justifyAgainst: "A reader expecting a causal claim.",
          },
        },
      },
    ],
  };
}

/** Issue #107, Run 2 — the model advising. */
function advisingAnswer() {
  return {
    sections: [
      {
        slot: "methodology",
        argument: "Justify a design that can separate the two effects.",
        literaturePoints: [],
        methodology: {
          design: {
            decision:
              "Which research design matches whether your question asks about association or change over time?",
            considerations: [
              "Choose a research design (e.g., cross-sectional, correlational).",
              "A single time point cannot show change, whatever the correlation says.",
            ],
            justifyAgainst: "A reader who expects a causal claim.",
          },
        },
      },
    ],
  };
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) {
    mock.mockReset();
  }

  mocks.isGeminiConfigured.mockReturnValue(false);
  mocks.getGroqProvider.mockReturnValue(groq);
  mocks.getOpenRouterProvider.mockReturnValue(null);
});

describe("the prompt states the boundary it enforces", () => {
  it("carries the mood rules", () => {
    const prompt = buildOutlinePrompt(input, { strict: false });

    expect(prompt).toContain('must be a QUESTION');
    expect(prompt).toContain("never \"Use convenience sampling.\"");
  });

  it("names the failure in the stricter preamble", () => {
    const strict = buildOutlinePrompt(input, { strict: true });

    expect(strict).toContain("decided the student's methodology for them");
  });
});

describe("a run whose guidance decides for the student", () => {
  it("retries once with the stricter prompt", async () => {
    mocks.completeStructured
      .mockResolvedValueOnce(decidingAnswer())
      .mockResolvedValueOnce(advisingAnswer());

    const run = await runOutlineBriefs(input);

    expect(mocks.completeStructured).toHaveBeenCalledTimes(2);

    const secondPrompt = mocks.completeStructured.mock.calls[1]?.[1]?.[0]
      ?.content as string;
    expect(secondPrompt).toContain("decided the student's methodology for them");

    // The retry succeeded, so the guidance is kept.
    expect(run.briefs.get("sec1")?.methodology?.design?.decision).toContain(
      "Which research design",
    );
  });

  it("drops the guidance rather than storing it when the retry also decides", async () => {
    mocks.completeStructured.mockResolvedValue(decidingAnswer());

    const run = await runOutlineBriefs(input);

    expect(mocks.completeStructured).toHaveBeenCalledTimes(2);

    const brief = run.briefs.get("sec1");

    // Dropped...
    expect(brief?.methodology).toBeNull();
    // ...and the rest of the brief survives. Losing the argument to punish the
    // guidance would be the worse trade.
    expect(brief?.argument).toContain("separate the two effects");
  });
});

describe("a run whose guidance advises", () => {
  it("stores it on the first attempt, with no retry", async () => {
    mocks.completeStructured.mockResolvedValue(advisingAnswer());

    const run = await runOutlineBriefs(input);

    expect(mocks.completeStructured).toHaveBeenCalledTimes(1);

    const design = run.briefs.get("sec1")?.methodology?.design;
    expect(design?.decision).toContain("Which research design");
    expect(design?.considerations).toHaveLength(2);
  });
});

describe("guidance that is absent rather than wrong", () => {
  // A retry costs a second metered call. It is worth paying to stop a student
  // being handed their methodology decisions; it is not worth paying because
  // the model left a field blank, which is a legitimate answer.

  it("does not retry when the guidance comes back empty", async () => {
    mocks.completeStructured.mockResolvedValue({
      sections: [
        {
          slot: "methodology",
          argument: "Justify a design that can separate the two effects.",
          literaturePoints: [],
          methodology: {
            design: { decision: "", considerations: [], justifyAgainst: "" },
            sampling: "",
          },
        },
      ],
    });

    const run = await runOutlineBriefs(input);

    expect(mocks.completeStructured).toHaveBeenCalledTimes(1);
    expect(run.briefs.get("sec1")?.methodology).toBeNull();
  });

  it("does not retry when the model omitted guidance altogether", async () => {
    mocks.completeStructured.mockResolvedValue({
      sections: [
        {
          slot: "methodology",
          argument: "Justify a design that can separate the two effects.",
          literaturePoints: [],
        },
      ],
    });

    await runOutlineBriefs(input);

    expect(mocks.completeStructured).toHaveBeenCalledTimes(1);
  });
});

describe("validateBriefs reports what it rejected", () => {
  it("names the slot when guidance is refused", () => {
    const result = validateBriefs(decidingAnswer(), targets, pack, {
      generic: false,
      packSourceIds: ["s1"],
      dropRejectedGuidance: false,
    });

    expect(result?.guidanceRejectedSlots).toEqual(["methodology"]);
  });

  it("reports nothing for guidance that advises", () => {
    const result = validateBriefs(advisingAnswer(), targets, pack, {
      generic: false,
      packSourceIds: ["s1"],
      dropRejectedGuidance: false,
    });

    expect(result?.guidanceRejectedSlots).toEqual([]);
  });
});

describe("guidance that skipped the question", () => {
  // #112 review, P2. `decision` is layer 1 — the half of this boundary that is
  // enforced rather than detected — and a response that left it blank was
  // being stored anyway, rendering a decision panel with no decision in it.
  // It is a refusal, not an absence: there is content, it just isn't in the
  // shape the contract requires, so it earns the same retry as a wrong mood.

  function noQuestionAnswer() {
    return {
      sections: [
        {
          slot: "methodology",
          argument: "Justify a design that can separate the two effects.",
          literaturePoints: [],
          methodology: {
            design: {
              decision: "",
              considerations: [
                "Choose a research design (e.g., cross-sectional, correlational).",
              ],
              justifyAgainst: "A reader who expects a causal claim.",
            },
          },
        },
      ],
    };
  }

  it("retries once, and keeps the retry that asks one", async () => {
    mocks.completeStructured
      .mockResolvedValueOnce(noQuestionAnswer())
      .mockResolvedValueOnce(advisingAnswer());

    const run = await runOutlineBriefs(input);

    expect(mocks.completeStructured).toHaveBeenCalledTimes(2);
    expect(run.briefs.get("sec1")?.methodology?.design?.decision).toContain(
      "Which research design",
    );
  });

  it("drops it when the retry omits the question too", async () => {
    mocks.completeStructured.mockResolvedValue(noQuestionAnswer());

    const run = await runOutlineBriefs(input);

    expect(mocks.completeStructured).toHaveBeenCalledTimes(2);
    expect(run.briefs.get("sec1")?.methodology).toBeNull();
    expect(run.briefs.get("sec1")?.argument).toContain("separate the two effects");
  });

  it("names the slot it refused", () => {
    const result = validateBriefs(noQuestionAnswer(), targets, pack, {
      generic: false,
      packSourceIds: ["s1"],
      dropRejectedGuidance: false,
    });

    expect(result?.guidanceRejectedSlots).toEqual(["methodology"]);
  });
});
