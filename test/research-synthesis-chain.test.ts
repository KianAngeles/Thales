import { beforeEach, describe, expect, it, vi } from "vitest";

// The synthesis chain on the free path.
//
// Synthesis runs Gemini first, then Groq, then OpenRouter. When Gemini cannot
// answer, an eleven-source pack meets the same walls source cards did: Groq's
// free tier refuses any request over 8,000 tokens, and a retired OpenRouter
// slug refuses everything. Unlike a paper, a pack cannot be trimmed to fit —
// every card is a source the analysis has to see — so the chain falls through,
// and when nothing is left the student has to be told whether waiting helps.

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
  buildSynthesisPrompt,
  runSynthesis,
  synthesisRequestSize,
} from "@/src/features/research/server/synthesis";
import { withGeminiLimit } from "@/src/features/usage/server/gemini-limit";
import { buildSourcePack } from "@/src/features/research/server/citation-validation";
import {
  classifyProviderFailure,
  ProviderChainError,
  ProviderRequestError,
} from "@/src/lib/ai/provider-errors";

const groq = { id: "GROQ", label: "Groq", endpoint: "https://example.invalid", structuredModel: "groq-test", maxRequestTokens: 8_000 };
const openRouter = { id: "OPENROUTER", label: "OpenRouter", endpoint: "https://example.invalid", structuredModel: "or-test", maxRequestTokens: null };

const packed = Array.from({ length: 11 }, (_, index) => ({
  index: index + 1,
  id: `s${index + 1}`,
  title: `Paper ${index + 1}`,
  text: `Title: Paper ${index + 1}\nFindings:\n- Workload related to burnout.`,
}));

const input = {
  packed,
  pack: buildSourcePack(packed),
  researchQuestion: "How does workload relate to burnout?",
  field: "Education",
};

const answer = {
  themes: [
    { name: "Workload", claims: [{ text: "Workload predicts burnout.", sourceIds: ["[S1]", "[S2]"] }] },
  ],
  unthemedSourceIds: [],
  contradictions: [],
  gapAnalysis: {
    gaps: [{ text: "No study of rural schools.", sourceIds: [] }],
    justification: "A rural study would fill the gap.",
    matchesResearchQuestion: true,
    mismatchExplanation: "",
  },
};

function refusal(label: string, status: number, message: string, retryAfter?: string) {
  return new ProviderRequestError(
    label,
    message,
    classifyProviderFailure({ status, message, retryAfter: retryAfter ?? null }),
  );
}

const GROQ_413 = refusal(
  "Groq",
  413,
  "Request too large for model `openai/gpt-oss-120b` on tokens per minute (TPM): Limit 8000, Requested 14210, please reduce your message size and try again.",
  "6",
);
const OPENROUTER_RETIRED = refusal(
  "OpenRouter",
  404,
  "This model is unavailable for free. The paid version is available now - use this slug instead: openai/gpt-oss-20b",
);

beforeEach(() => {
  for (const mock of Object.values(mocks)) {
    mock.mockReset();
  }
  mocks.isGeminiConfigured.mockReturnValue(true);
  mocks.getGroqProvider.mockReturnValue(groq);
  mocks.getOpenRouterProvider.mockReturnValue(openRouter);
  mocks.generateGeminiResearchJson.mockResolvedValue(answer);
  mocks.completeStructured.mockResolvedValue(answer);
});

it("names the model Google says answered, not the one asked for", async () => {
  mocks.generateGeminiResearchJson.mockImplementation(async ({ onAnswer }) => { onAnswer?.("gemini-3.5-flash-lite"); return answer; });
  expect(await runSynthesis(input)).toMatchObject({ provider: "GEMINI", model: "gemini-3.5-flash-lite" });
});

describe("when Gemini cannot answer", () => {
  it("falls past Groq's 413 to a provider that takes the whole pack", async () => {
    mocks.generateGeminiResearchJson.mockRejectedValue(
      refusal("Gemini", 429, "Resource has been exhausted (e.g. check quota).", "30"),
    );
    mocks.completeStructured.mockImplementation(async (provider: { label: string }) => {
      if (provider.label === "Groq") {
        throw GROQ_413;
      }

      return answer;
    });

    const run = await runSynthesis(input);

    expect(run.provider).toBe("OPENROUTER");
    expect(run.themeMap.themes[0].claims[0].sourceIds).toEqual(["s1", "s2"]);
  });

  it("gives the free models room for a full eleven-source answer", async () => {
    mocks.isGeminiConfigured.mockReturnValue(false);

    await runSynthesis(input);

    const [, , options] = mocks.completeStructured.mock.calls[0];
    expect(options.maxTokens).toBeGreaterThanOrEqual(8_192);
  });
});

describe("when every provider refuses", () => {
  it("does not tell the student to wait when nothing can take the pack", async () => {
    mocks.isGeminiConfigured.mockReturnValue(false);
    mocks.completeStructured.mockImplementation(async (provider: { label: string }) => {
      throw provider.label === "Groq" ? GROQ_413 : OPENROUTER_RETIRED;
    });

    const error = await runSynthesis(input).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ProviderChainError);
    expect((error as ProviderChainError).transient).toBe(false);
    expect((error as Error).message).toMatch(/waiting won't help/);
    expect((error as Error).message).not.toMatch(/come back/i);
  });

  it("says when to retry when Gemini is only at its limit", async () => {
    mocks.generateGeminiResearchJson.mockRejectedValue(
      refusal("Gemini", 429, "Resource has been exhausted.", "45"),
    );
    mocks.completeStructured.mockImplementation(async (provider: { label: string }) => {
      throw provider.label === "Groq" ? GROQ_413 : OPENROUTER_RETIRED;
    });

    const error = (await runSynthesis(input).catch((caught: unknown) => caught)) as ProviderChainError;

    expect(error.transient).toBe(true);
    expect(error.retryAfterSeconds).toBe(45);
    expect(error.message).toContain("Come back in about 1 minute.");
  });
});

describe("synthesisRequestSize — #101", () => {
  it("measures the stricter prompt with every card in it", () => {
    // The hold used to price a flat 1,200 characters, with no pack in it at all.
    const size = synthesisRequestSize(input);

    expect(size.promptChars).toBe(
      buildSynthesisPrompt(input, { strict: true }).length,
    );
    expect(size.promptChars).toBeGreaterThan(
      packed.reduce((total, source) => total + source.text.length, 0),
    );
    // The ceiling the call actually passes, not the 4,096 default.
    expect(size.maxOutputTokens).toBe(8_192);
  });

  it("keeps Gemini's output ceiling separate from the reservation estimate", async () => {
    await runSynthesis(input);

    const [request] = mocks.generateGeminiResearchJson.mock.calls[0];
    expect(request.maxOutputTokens).toBe(8_192);
    expect(synthesisRequestSize(input).estimatedOutputTokens).toBe(3_000);
  });

  it("reserves more output for larger packs, up to the prior estimate", () => {
    const sizeFor = (count: number) =>
      synthesisRequestSize({
        ...input,
        packed: Array.from({ length: count }, (_, index) => ({
          ...packed[0],
          index: index + 1,
        })),
      }).estimatedOutputTokens;

    expect(sizeFor(12)).toBe(3_000);
    expect(sizeFor(16)).toBeGreaterThan(sizeFor(12));
    expect(sizeFor(25)).toBe(4_916);
  });
});

describe("when the day's Gemini requests are used up", () => {
  it("goes to Groq without trying Gemini", async () => {
    mocks.isGeminiConfigured.mockReturnValue(true);
    mocks.getGroqProvider.mockReturnValue({ ...groq, maxRequestTokens: null });
    mocks.completeStructured.mockResolvedValue(answer);

    const run = await withGeminiLimit(async () => { throw new Error("limit"); }, () => runSynthesis(input));

    expect(run).toMatchObject({ provider: "GROQ" });
    expect(mocks.generateGeminiResearchJson).not.toHaveBeenCalled();
  });
});
