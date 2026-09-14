import { beforeEach, describe, expect, it, vi } from "vitest";
import { DocumentExtractionStatus } from "@prisma/client";

// Source cards on the free tier: fitting the paper to what each provider
// accepts, and saying what happened when none of them would take it.
//
// The failure this covers, from the R3-19 manual pass: every card on a normal
// journal article failed, because the whole extraction (9,332 tokens) went to
// a Groq free tier that refuses any single request over 8,000 — and the
// student was told to "try again in a few minutes", which could never work.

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

import { generateSourceCardFromText } from "@/src/features/research/server/source-cards";
import {
  classifyProviderFailure,
  ProviderChainError,
  ProviderRequestError,
} from "@/src/lib/ai/provider-errors";
import { estimatePromptTokens } from "@/src/lib/ai/token-budget";

const groq = {
  id: "GROQ",
  label: "Groq",
  endpoint: "https://example.invalid",
  structuredModel: "groq-test",
  maxRequestTokens: 8_000,
};

const openRouter = {
  id: "OPENROUTER",
  label: "OpenRouter",
  endpoint: "https://example.invalid",
  structuredModel: "or-test",
  maxRequestTokens: null,
};

/** A normal-length article: long enough that Groq's free tier refuses it whole. */
const longPaper = [
  "Abstract",
  "Workload and burnout among secondary teachers.",
  "",
  "Teachers reported heavy workloads and emotional exhaustion across schools. ".repeat(1_600),
  "",
  "Conclusion",
  "Workload predicts burnout.",
  "",
  "References",
  "Reyes, A. (2019). Workload. Journal, 1, 1-9.\n".repeat(300),
].join("\n");

const input = {
  title: "Teacher workload and burnout",
  extractedText: longPaper,
  extractionStatus: DocumentExtractionStatus.READY,
  researchQuestion: "How does workload relate to burnout?",
  field: "Education",
};

const answer = {
  objective: "Whether workload predicts burnout among secondary teachers.",
  method: {
    design: "Cross-sectional survey",
    sample: "412 teachers",
    instrument: "Maslach Burnout Inventory",
    setting: "Region IV-A",
    yearOfData: "2019",
  },
  findings: [{ claim: "Workload correlated with exhaustion.", pageRef: "" }],
  limitations: ["Single region."],
  relevanceToQuestion: "Measures the outcome this project asks about.",
};

function sentPrompt(call = 0): string {
  const [, messages] = mocks.completeStructured.mock.calls[call];
  return String(messages[0].content);
}

function refusal(label: string, status: number, message: string, retryAfter?: string) {
  return new ProviderRequestError(
    label,
    message,
    classifyProviderFailure({ status, message, retryAfter: retryAfter ?? null }),
  );
}

function groqTooLarge(requested: number) {
  return refusal(
    "Groq",
    413,
    `Request too large for model \`openai/gpt-oss-120b\` in organization \`org_x\` service tier \`on_demand\` on tokens per minute (TPM): Limit 8000, Requested ${requested}, please reduce your message size and try again.`,
    "6",
  );
}

const OPENROUTER_RETIRED =
  "This model is unavailable for free. The paid version is available now - use this slug instead: openai/gpt-oss-20b";

beforeEach(() => {
  for (const mock of Object.values(mocks)) {
    mock.mockReset();
  }
  mocks.isGeminiConfigured.mockReturnValue(true);
  mocks.getGroqProvider.mockReturnValue(groq);
  mocks.getOpenRouterProvider.mockReturnValue(null);
  mocks.completeStructured.mockResolvedValue(answer);
});

describe("fitting the paper to a provider's request limit", () => {
  it("sends Groq's free tier a prompt estimated under its 8,000 tokens", async () => {
    await generateSourceCardFromText(input);

    expect(estimatePromptTokens(sentPrompt().length)).toBeLessThanOrEqual(8_000 * 0.9);
  });

  it("says the card is a partial read when the middle was left out", async () => {
    const run = await generateSourceCardFromText(input);

    expect(run.partialRead).toBe(true);
  });

  it("tells the model the middle is missing, so it does not fill the gap", async () => {
    await generateSourceCardFromText(input);

    expect(sentPrompt()).toMatch(/Only part of this paper is below/);
    expect(sentPrompt()).toMatch(/characters from the middle of this paper were not included/);
  });

  it("keeps the start and end of the paper, and drops its reference list", async () => {
    await generateSourceCardFromText(input);

    expect(sentPrompt()).toContain("Abstract");
    expect(sentPrompt()).toContain("Workload predicts burnout.");
    expect(sentPrompt()).not.toContain("Reyes, A. (2019)");
  });

  it("gives a provider without a request limit the whole paper", async () => {
    mocks.getGroqProvider.mockReturnValue(null);
    mocks.getOpenRouterProvider.mockReturnValue(openRouter);

    const shortPaper = "A paragraph about workload and burnout. ".repeat(1_000).trim();
    const run = await generateSourceCardFromText({ ...input, extractedText: shortPaper });

    expect(sentPrompt()).toContain(shortPaper);
    expect(run.partialRead).toBe(false);
    expect(sentPrompt()).not.toMatch(/Only part of this paper is below/);
  });

  it("calls a paper past the 80 kB ceiling partial on any provider", async () => {
    // The ceiling was always there (truncateGrounding) — it just cut the end
    // off silently. Now the same cut is visible.
    mocks.getGroqProvider.mockReturnValue(null);
    mocks.getOpenRouterProvider.mockReturnValue(openRouter);

    const run = await generateSourceCardFromText({
      ...input,
      extractedText: "Teachers reported heavy workloads. ".repeat(4_000),
    });

    expect(run.partialRead).toBe(true);
    expect(sentPrompt().length).toBeLessThan(90_000);
  });

  it("does not call a card partial when the paper fit Groq whole", async () => {
    const run = await generateSourceCardFromText({
      ...input,
      extractedText: "A paragraph about workload and burnout. ".repeat(300),
    });

    expect(run.partialRead).toBe(false);
  });

  it("reports the read of the provider that actually answered", async () => {
    // A ~50 kB paper: too long for Groq's free tier, whole for OpenRouter.
    // Groq gets a trimmed paper and is busy; OpenRouter reads it all.
    const mediumPaper = "Teachers reported heavy workloads and emotional exhaustion. ".repeat(850);
    mocks.getOpenRouterProvider.mockReturnValue(openRouter);
    mocks.completeStructured
      .mockRejectedValueOnce(refusal("Groq", 429, "Rate limit reached.", "40"))
      .mockResolvedValueOnce(answer);

    const run = await generateSourceCardFromText({ ...input, extractedText: mediumPaper });

    expect(run.provider).toBe("OPENROUTER");
    expect(run.partialRead).toBe(false);
    expect(sentPrompt(1).length).toBeGreaterThan(sentPrompt(0).length);
  });
});

describe("a 413 the estimate did not see coming", () => {
  it("shrinks the paper by what the refusal reported, and asks the same provider once more", async () => {
    mocks.completeStructured
      .mockRejectedValueOnce(groqTooLarge(10_000))
      .mockResolvedValueOnce(answer);

    const run = await generateSourceCardFromText(input);

    expect(run.provider).toBe("GROQ");
    expect(mocks.completeStructured).toHaveBeenCalledTimes(2);
    // 8,000 of 10,000, with the margin: at most 72% of the refused prompt.
    expect(sentPrompt(1).length).toBeLessThanOrEqual(Math.ceil(sentPrompt(0).length * 0.72));
  });

  it("does not shrink twice — a second 413 moves on to the next provider", async () => {
    mocks.getOpenRouterProvider.mockReturnValue(openRouter);
    mocks.completeStructured
      .mockRejectedValueOnce(groqTooLarge(10_000))
      .mockRejectedValueOnce(groqTooLarge(8_400))
      .mockResolvedValueOnce(answer);

    const run = await generateSourceCardFromText(input);

    expect(mocks.completeStructured).toHaveBeenCalledTimes(3);
    expect(run.provider).toBe("OPENROUTER");
  });
});

describe("when every provider refuses", () => {
  it("never says to wait for a card that can never fit", async () => {
    // The exact pair from the manual pass.
    mocks.getOpenRouterProvider.mockReturnValue(openRouter);
    mocks.completeStructured.mockImplementation(async (provider: { label: string }) => {
      throw provider.label === "Groq"
        ? groqTooLarge(9_332)
        : refusal("OpenRouter", 404, OPENROUTER_RETIRED);
    });

    const error = await generateSourceCardFromText(input).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ProviderChainError);
    expect((error as ProviderChainError).transient).toBe(false);
    expect((error as Error).message).not.toMatch(/try again|few minutes/i);
    expect((error as Error).message).toMatch(/waiting will not change this/i);
  });

  it("says when to try again when the providers are only busy", async () => {
    mocks.getOpenRouterProvider.mockReturnValue(openRouter);
    mocks.completeStructured.mockImplementation(async (provider: { label: string }) => {
      throw refusal(provider.label, 429, "Rate limit reached.", provider.label === "Groq" ? "41" : "90");
    });

    const error = (await generateSourceCardFromText(input).catch(
      (caught: unknown) => caught,
    )) as ProviderChainError;

    expect(error.transient).toBe(true);
    expect(error.retryAfterSeconds).toBe(41);
  });

  it("does not ask again with the stricter prompt after a refusal", async () => {
    // A refusal is not a prompt problem. Asking again more firmly would only
    // spend the per-minute window a retry is waiting on.
    mocks.completeStructured.mockRejectedValue(
      refusal("Groq", 429, "Rate limit reached.", "30"),
    );

    await generateSourceCardFromText(input).catch(() => undefined);

    expect(mocks.completeStructured).toHaveBeenCalledTimes(1);
  });
});
