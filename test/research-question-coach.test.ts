import { beforeEach, describe, expect, it, vi } from "vitest";
import { withGeminiLimit } from "@/src/features/usage/server/gemini-limit";
import { ResearchLevel, ResearchPaperType } from "@prisma/client";

// The ADVICE-level coach run: docs/research/roadmap.md §4 and
// docs/research/grounding-and-citations.md §3.
//
// The coach has no sources in context — none exist until R2 — so it may give
// process guidance and nothing else. The tests that matter here are the ones
// about what it must refuse to do, not the happy path.

const mocks = vi.hoisted(() => ({
  completeStructured: vi.fn(),
  getGroqProvider: vi.fn(),
  getOpenRouterProvider: vi.fn(),
  isGeminiConfigured: vi.fn(),
  generateGeminiResearchJson: vi.fn(),
}));

// The provider modules reach the usage meter, which reaches the Prisma client
// and its env check. Mocked the way test/usage-meter.test.ts does it, so this
// file needs no DATABASE_URL to test a function that never touches a database.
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
  coachRequestSize,
  FabricatedCitationError,
  runQuestionCoach,
} from "@/src/features/research/server/question-coach";

const input = {
  topic: "Teacher workload and burnout",
  field: "Education",
  paperType: ResearchPaperType.THESIS,
  level: ResearchLevel.UNDERGRADUATE,
};

const goodResponse = {
  critique: "The topic names a population but no measurable outcome.",
  candidates: [
    { question: "Q1?", tradeOff: "Narrow but feasible.", feasibility: "STRONG" },
    { question: "Q2?", tradeOff: "Broader.", feasibility: "MODERATE" },
    { question: "Q3?", tradeOff: "Hard to sample.", feasibility: "WEAK" },
  ],
  warnings: [],
};

const groq = {
  id: "GROQ",
  label: "Groq",
  endpoint: "https://example.invalid",
  structuredModel: "groq-test",
};

beforeEach(() => {
  for (const mock of Object.values(mocks)) {
    mock.mockReset();
  }
  mocks.isGeminiConfigured.mockReturnValue(false);
  mocks.getGroqProvider.mockReturnValue(groq);
  mocks.getOpenRouterProvider.mockReturnValue(null);
});

describe("the prompt", () => {
  it("forbids citations and empirical claims outright", () => {
    const prompt = buildCoachPrompt(input, { strict: false });

    // ADVICE level per §3: process guidance only. These are the two things the
    // level exists to prevent, so they are stated rather than implied.
    expect(prompt).toMatch(/cite|citation/i);
    expect(prompt).toMatch(/never|must not|do not/i);
  });

  it("carries the project metadata the level does allow", () => {
    const prompt = buildCoachPrompt(input, { strict: false });

    // §3: "Project metadata only (field, level, paper type)".
    expect(prompt).toContain("Teacher workload and burnout");
    expect(prompt).toContain("Education");
    expect(prompt.toLowerCase()).toContain("thesis");
    expect(prompt.toLowerCase()).toContain("undergraduate");
  });

  it("says more on the retry than it did the first time", () => {
    // The retry is only worth a second provider call if it actually asks for
    // something different.
    expect(buildCoachPrompt(input, { strict: true }).length).toBeGreaterThan(
      buildCoachPrompt(input, { strict: false }).length,
    );
  });

  it("works for a project with no field named", () => {
    expect(() =>
      buildCoachPrompt({ ...input, field: null }, { strict: false }),
    ).not.toThrow();
  });
});

describe("when no provider is configured", () => {
  beforeEach(() => {
    mocks.isGeminiConfigured.mockReturnValue(false);
    mocks.getGroqProvider.mockReturnValue(null);
    mocks.getOpenRouterProvider.mockReturnValue(null);
  });

  it("refuses without calling any provider", async () => {
    // The refusal test §4 asks for. Asserting zero calls rather than just an
    // error: a refusal that still spends a request is a bug the message hides.
    await expect(runQuestionCoach(input)).rejects.toThrow();

    expect(mocks.completeStructured).not.toHaveBeenCalled();
    expect(mocks.generateGeminiResearchJson).not.toHaveBeenCalled();
  });

  it("names the keys an operator would need to add in the log, not to the student", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(runQuestionCoach(input)).rejects.toThrow(
      "Thales can't reach its AI right now. Nothing was saved. Please try again later.",
    );
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/GEMINI_API_KEY/));
    log.mockRestore();
  });
});

describe("a clean run", () => {
  it("returns the parsed result and the provider that answered", async () => {
    mocks.completeStructured.mockResolvedValue(goodResponse);

    const result = await runQuestionCoach(input);

    expect(result.value.candidates).toHaveLength(3);
    expect(result.provider).toBe("GROQ");
    expect(result.model).toBe("groq-test");
    expect(mocks.completeStructured).toHaveBeenCalledTimes(1);
  });
});

describe("the bare author-year backstop", () => {
  const cited = {
    ...goodResponse,
    critique: "As Smith (2019) shows, workload predicts burnout.",
  };

  it("rejects a cited response and retries once with the stricter prompt", async () => {
    mocks.completeStructured
      .mockResolvedValueOnce(cited)
      .mockResolvedValueOnce(goodResponse);

    const result = await runQuestionCoach(input);

    expect(mocks.completeStructured).toHaveBeenCalledTimes(2);
    expect(result.value.critique).toBe(goodResponse.critique);
  });

  it("fails honestly rather than shipping a citation that survived the retry", async () => {
    // The coach has no sources, so any citation it produces is invented — and
    // a fabricated reference is the one error a student new to the field
    // cannot catch. Failing is correct; shipping it is not.
    mocks.completeStructured.mockResolvedValue(cited);

    await expect(runQuestionCoach(input)).rejects.toThrow(FabricatedCitationError);
    expect(mocks.completeStructured).toHaveBeenCalledTimes(2);
  });

  it("catches a citation hidden in a candidate rather than the critique", async () => {
    mocks.completeStructured.mockResolvedValue({
      ...goodResponse,
      candidates: [
        ...goodResponse.candidates.slice(0, 2),
        {
          question: "Q3?",
          tradeOff: "Contested (Reyes et al., 2021).",
          feasibility: "WEAK",
        },
      ],
    });

    await expect(runQuestionCoach(input)).rejects.toThrow(FabricatedCitationError);
  });
});

describe("unparseable output", () => {
  it("retries once, then succeeds if the second attempt is usable", async () => {
    mocks.completeStructured
      .mockResolvedValueOnce({ nonsense: true })
      .mockResolvedValueOnce(goodResponse);

    const result = await runQuestionCoach(input);

    expect(mocks.completeStructured).toHaveBeenCalledTimes(2);
    expect(result.value.candidates).toHaveLength(3);
  });

  it("fails with an honest message after the retry", async () => {
    mocks.completeStructured.mockResolvedValue({ nonsense: true });

    await expect(runQuestionCoach(input)).rejects.toThrow();
    expect(mocks.completeStructured).toHaveBeenCalledTimes(2);
  });
});

describe("provider failure", () => {
  it("falls through to the next provider before giving up", async () => {
    mocks.getOpenRouterProvider.mockReturnValue({
      id: "OPENROUTER",
      label: "OpenRouter",
      endpoint: "https://example.invalid",
      structuredModel: "or-test",
    });
    mocks.completeStructured
      .mockRejectedValueOnce(new Error("groq is rate limited"))
      .mockResolvedValueOnce(goodResponse);

    const result = await runQuestionCoach(input);

    expect(result.provider).toBe("OPENROUTER");
  });
});

// #101. The hold is only honest if it prices the prompt the run sends and the
// ceiling every provider answers under — Gemini included, which otherwise
// answers up to its own model default, far past what was reserved.
describe("what the hold prices", () => {
  it("measures the stricter prompt, the longer of the two a run can send", () => {
    const size = coachRequestSize(input);

    expect(size.promptChars).toBe(
      buildCoachPrompt(input, { strict: true }).length,
    );
    expect(size.promptChars).toBeGreaterThan(
      buildCoachPrompt(input, { strict: false }).length,
    );
    // Well past the flat 1,200 characters the hold used to assume.
    expect(size.promptChars).toBeGreaterThan(1_200);
  });

  it("names the model Google says answered", async () => {
    mocks.isGeminiConfigured.mockReturnValue(true);
    mocks.generateGeminiResearchJson.mockImplementation(async ({ onAnswer }) => { onAnswer?.("gemini-3.5-flash-lite"); return goodResponse; });
    expect(await runQuestionCoach(input)).toMatchObject({ provider: "GEMINI", model: "gemini-3.5-flash-lite" });
  });

  it("caps Gemini at the ceiling the hold priced", async () => {
    mocks.isGeminiConfigured.mockReturnValue(true);
    mocks.generateGeminiResearchJson.mockResolvedValue(goodResponse);

    await runQuestionCoach(input);

    expect(mocks.generateGeminiResearchJson).toHaveBeenCalledWith(
      expect.objectContaining({
        maxOutputTokens: coachRequestSize(input).maxOutputTokens,
      }),
    );
  });

  it("caps the text providers at the same ceiling", async () => {
    mocks.completeStructured.mockResolvedValue(goodResponse);

    await runQuestionCoach(input);

    expect(mocks.completeStructured.mock.calls[0][2]).toEqual(
      expect.objectContaining({
        maxTokens: coachRequestSize(input).maxOutputTokens,
      }),
    );
  });
});

describe("when the day's Gemini requests are used up", () => {
  it("goes to Groq without trying Gemini", async () => {
    mocks.isGeminiConfigured.mockReturnValue(true);
    mocks.getGroqProvider.mockReturnValue(groq);
    mocks.completeStructured.mockResolvedValue(goodResponse);

    const run = await withGeminiLimit(async () => { throw new Error("limit"); }, () => runQuestionCoach(input));

    expect(run).toMatchObject({ provider: "GROQ" });
    expect(mocks.generateGeminiResearchJson).not.toHaveBeenCalled();
  });
});
