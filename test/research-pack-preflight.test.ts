import { beforeEach, describe, expect, it, vi } from "vitest";

// The pre-flight token check on synthesis and outline packs — issue #105.
//
// Before this existed, `maxRequestTokens` was honoured only in
// `server/source-cards.ts`. An over-budget synthesis or outline prompt was sent,
// rejected by the provider, recorded as a generic attempt failure, and the chain
// fell through — so a student was never told the request was too large, and never
// told that reducing the source count is the one action that fixes it.
//
// Two properties matter here and they pull against each other, which is why both
// are tested rather than just the refusal:
//
// 1. An over-budget pack is **refused without a request being made**. Not
//    "refused with a better message" — the provider is never called.
// 2. A pack **just under** the budget is still attempted. A check that refused
//    everything near the ceiling would have removed a working case to fix a
//    broken one, and nothing in the message would reveal that.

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

import { ResearchTemplate } from "@prisma/client";
import {
  checkPackFits,
  packTooLargeChainError,
  packTooLargeError,
} from "@/src/features/research/server/source-pack";
import { buildSourcePack } from "@/src/features/research/server/citation-validation";
import {
  buildOutlinePrompt,
  runOutlineBriefs,
} from "@/src/features/research/server/outline";
import {
  buildSynthesisPrompt,
  runSynthesis,
} from "@/src/features/research/server/synthesis";
import { getTemplateSlots } from "@/src/features/research/domain/templates";
import { promptCharBudget } from "@/src/lib/ai/token-budget";
import { ProviderChainError, ProviderRequestError } from "@/src/lib/ai/provider-errors";

const GROQ_LIMIT = 8_000;
/** 25,200 characters at the time of writing: 8000 * 0.9 * 3.5. */
const BUDGET = promptCharBudget(GROQ_LIMIT);

const groq = {
  id: "GROQ",
  label: "Groq",
  endpoint: "https://example.invalid",
  structuredModel: "groq-test",
  maxRequestTokens: GROQ_LIMIT,
};

const openRouter = {
  id: "OPENROUTER",
  label: "OpenRouter",
  endpoint: "https://example.invalid",
  structuredModel: "or-test",
  maxRequestTokens: null,
};

const sections = getTemplateSlots(ResearchTemplate.FIVE_CHAPTER).map((slot) => ({
  id: `sec-${slot.slot}`,
  slot: slot.slot,
  title: slot.title,
  order: slot.order,
  purpose: slot.purpose,
  avoid: slot.avoid,
}));

function packOf(count: number, charsPerCard: number) {
  return Array.from({ length: count }, (_, index) => ({
    index: index + 1,
    id: `s${index + 1}`,
    title: `Paper ${index + 1}`,
    text: "x".repeat(charsPerCard),
  }));
}

function outlineInput(packed: ReturnType<typeof packOf>) {
  return {
    sections,
    packed,
    pack: buildSourcePack(packed),
    researchQuestion: "How does workload relate to burnout?",
    field: "Education",
    level: "UNDERGRADUATE",
    paperType: "THESIS",
    synthesisDigest: "Theme: Workload\n  - A claim. [S1]",
  };
}

function synthesisInput(packed: ReturnType<typeof packOf>) {
  return {
    packed,
    pack: buildSourcePack(packed),
    researchQuestion: "How does workload relate to burnout?",
    field: "Education",
  };
}

/**
 * A pack of `count` cards sized so the built prompt lands `delta` characters
 * either side of the budget. Solved against the real builder rather than
 * assumed, so the boundary cases stay true if the prompt's wording changes.
 */
function packAtBudget(
  /** Returns the built prompt's length in characters. */
  build: (packed: ReturnType<typeof packOf>) => number,
  count: number,
  delta: number,
) {
  // Prompt length is linear in the per-card size, so solve it rather than
  // iterating: measure the slope from two points, then land on the target and
  // nudge for rounding.
  const a = build(packOf(count, 1_000));
  const b = build(packOf(count, 2_000));
  const slope = (b - a) / 1_000;
  const base = a - slope * 1_000;
  const target = BUDGET + delta;

  let per = Math.max(1, Math.round((target - base) / slope));

  // Walk the last few characters so the sign of `delta` is exact: a case meant
  // to be one character under the budget must not land one over it.
  for (let i = 0; i < 50; i += 1) {
    const chars = build(packOf(count, per));

    if (delta < 0 ? chars <= target : chars > BUDGET) {
      break;
    }

    per += delta < 0 ? -1 : 1;
  }

  const packed = packOf(count, per);

  // Asserted rather than assumed. An earlier version of this helper read
  // `.length` off a builder that already returned a number, silently produced
  // empty cards, and made three refusal tests pass against a pack that fitted
  // comfortably — the tests reported green while testing nothing.
  const chars = build(packed);

  if (delta < 0 ? chars > BUDGET : chars <= BUDGET) {
    throw new Error(
      `packAtBudget failed to land ${delta < 0 ? "under" : "over"} the budget: ${chars} chars against ${BUDGET}`,
    );
  }

  return packed;
}

const outlineChars = (packed: ReturnType<typeof packOf>) =>
  buildOutlinePrompt(outlineInput(packed), { strict: true }).length;
const synthesisChars = (packed: ReturnType<typeof packOf>) =>
  buildSynthesisPrompt(synthesisInput(packed), { strict: true }).length;

const answer = {
  sections: [
    { slot: "introduction", argument: "Set up the problem.", literaturePoints: [] },
  ],
};

const synthesisAnswer = {
  themes: [{ name: "Workload", claims: [] }],
  unthemedSourceIds: [],
  contradictions: [],
  gapAnalysis: {
    gaps: [],
    justification: "",
    matchesResearchQuestion: true,
    mismatchExplanation: "",
  },
};

beforeEach(() => {
  for (const mock of Object.values(mocks)) {
    mock.mockReset();
  }

  mocks.isGeminiConfigured.mockReturnValue(false);
  mocks.getGroqProvider.mockReturnValue(groq);
  mocks.getOpenRouterProvider.mockReturnValue(null);
  mocks.completeStructured.mockResolvedValue(answer);
});

describe("checkPackFits", () => {
  it("passes anything when the provider has no ceiling", () => {
    // OpenRouter and Gemini. This check must narrow nothing that works today.
    for (const limit of [null, undefined, 0]) {
      expect(
        checkPackFits({
          promptChars: 10_000_000,
          overheadChars: 1_000,
          sourceCount: 40,
          maxRequestTokens: limit,
        }),
      ).toBeNull();
    }
  });

  it("passes a prompt exactly on the budget", () => {
    expect(
      checkPackFits({
        promptChars: BUDGET,
        overheadChars: 2_000,
        sourceCount: 10,
        maxRequestTokens: GROQ_LIMIT,
      }),
    ).toBeNull();
  });

  it("refuses a prompt one character over", () => {
    const fit = checkPackFits({
      promptChars: BUDGET + 1,
      overheadChars: 2_000,
      sourceCount: 10,
      maxRequestTokens: GROQ_LIMIT,
    });

    expect(fit).not.toBeNull();
    expect(fit?.limitTokens).toBe(GROQ_LIMIT);
    expect(fit?.sourceCount).toBe(10);
  });

  it("derives the fitting count from the cards actually in the pack", () => {
    // Not from a nominal card size. Cards vary by hundreds of characters, and a
    // count derived from an assumed size would send a student to a number that
    // still does not fit.
    const overheadChars = 2_000;
    const perCard = (BUDGET * 2 - overheadChars) / 10;
    const fit = checkPackFits({
      promptChars: BUDGET * 2,
      overheadChars,
      sourceCount: 10,
      maxRequestTokens: GROQ_LIMIT,
    });

    expect(fit?.maxSources).toBe(
      Math.floor((BUDGET - overheadChars) / perCard),
    );
  });

  it("floors the count, because a fractional card does not fit", () => {
    const fit = checkPackFits({
      promptChars: BUDGET + 999_999,
      overheadChars: 0,
      sourceCount: 3,
      maxRequestTokens: GROQ_LIMIT,
    });

    expect(Number.isInteger(fit?.maxSources)).toBe(true);
  });

  it("reports zero when even one card cannot fit", () => {
    const fit = checkPackFits({
      promptChars: BUDGET * 10,
      overheadChars: BUDGET,
      sourceCount: 1,
      maxRequestTokens: GROQ_LIMIT,
    });

    expect(fit?.maxSources).toBe(0);
  });
});

describe("the refusal a student reads", () => {
  it("names the count to reduce to, the estimate and the limit", () => {
    const error = packTooLargeChainError(
      {
        limitTokens: 8_000,
        estimatedTokens: 8_400,
        maxSources: 8,
        sourceCount: 11,
      },
      "write section briefs for",
    );

    expect(error.message).toContain("11 sources are too large");
    expect(error.message).toContain("Reduce to 8 sources");
    expect(error.message).toContain("8,400 tokens");
    expect(error.message).toContain("8,000-token limit");
  });

  it("says waiting will not help, because it will not", () => {
    const error = packTooLargeChainError(
      { limitTokens: 8_000, estimatedTokens: 8_400, maxSources: 8, sourceCount: 11 },
      "synthesise",
    );

    expect(error.message).toContain("waiting will not change it");
    expect(error.transient).toBe(false);
    expect(error.tooLarge).toBe(true);
  });

  it("is a PublicError, so the action surfaces it verbatim", () => {
    // ProviderChainError extends PublicError, which is what getErrorMessage
    // checks before falling back to a generic sentence.
    const error = packTooLargeChainError(
      { limitTokens: 8_000, estimatedTokens: 8_400, maxSources: 8, sourceCount: 11 },
      "synthesise",
    );

    expect(error).toBeInstanceOf(ProviderChainError);
  });

  it("does not tell a student to reduce to zero sources", () => {
    // That sentence carries no action. At this point the cards are the problem.
    const error = packTooLargeChainError(
      { limitTokens: 8_000, estimatedTokens: 30_000, maxSources: 0, sourceCount: 4 },
      "synthesise",
    );

    expect(error.message).not.toContain("Reduce to 0");
    expect(error.message).toContain("one source card alone exceeds");
  });

  it("uses the singular for a single remaining source", () => {
    const error = packTooLargeChainError(
      { limitTokens: 8_000, estimatedTokens: 9_000, maxSources: 1, sourceCount: 5 },
      "synthesise",
    );

    expect(error.message).toContain("Reduce to 1 source by");
  });

  it("carries no markdown, because the form states render plain text", () => {
    const error = packTooLargeChainError(
      { limitTokens: 8_000, estimatedTokens: 8_400, maxSources: 8, sourceCount: 11 },
      "synthesise",
    );

    expect(error.message).not.toContain("**");
  });

  it("shapes the per-provider failure so the chain can describe it", () => {
    const error = packTooLargeError("Groq", {
      limitTokens: 8_000,
      estimatedTokens: 8_400,
      maxSources: 8,
      sourceCount: 11,
    });

    expect(error).toBeInstanceOf(ProviderRequestError);
    expect(error.details.kind).toBe("too_large");
    expect(error.details.tokenLimit).toBe(8_000);
    expect(error.details.requestedTokens).toBe(8_400);
  });
});

describe("runOutlineBriefs — over budget", () => {
  it("makes NO provider call at all", async () => {
    // The property that matters. Not "a better error after the request" — the
    // request never happens.
    const packed = packAtBudget(outlineChars, 11, 5_000);

    await expect(runOutlineBriefs(outlineInput(packed))).rejects.toThrow(
      /too large/i,
    );
    expect(mocks.completeStructured).not.toHaveBeenCalled();
  });

  it("names the source count to reduce to", async () => {
    const packed = packAtBudget(outlineChars, 11, 5_000);

    await expect(runOutlineBriefs(outlineInput(packed))).rejects.toThrow(
      /Reduce to \d+ sources/,
    );
  });

  it("counts the section list and digest as overhead, not as cards", async () => {
    // The outline's overhead is much larger than the synthesis's — five sections
    // of purpose/avoid text plus the digest. A check that ignored it would offer
    // a fitting count that still does not fit.
    const packed = packAtBudget(outlineChars, 11, 5_000);
    let message = "";

    try {
      await runOutlineBriefs(outlineInput(packed));
    } catch (error) {
      message = (error as Error).message;
    }

    const suggested = Number(/Reduce to (\d+)/.exec(message)?.[1]);

    // Guarded, because a NaN here would make the assertion below pass against an
    // empty pack — which is exactly how this test passed while the three around
    // it failed.
    expect(Number.isInteger(suggested)).toBe(true);
    expect(suggested).toBeGreaterThan(0);
    expect(suggested).toBeLessThan(11);

    // The count it names actually fits...
    const reduced = packOf(suggested, packed[0].text.length);

    expect(outlineChars(reduced)).toBeLessThanOrEqual(BUDGET);

    // ...and is the largest that does, so the advice is not needlessly harsh.
    // An earlier version measured overhead with an *empty* pack, which flipped
    // `hasSources` false and dropped the citation rules from the measurement —
    // giving a count one source too high, which still did not fit.
    const oneMore = packOf(suggested + 1, packed[0].text.length);

    expect(outlineChars(oneMore)).toBeGreaterThan(BUDGET);
  });
});

describe("runOutlineBriefs — just under budget", () => {
  it("still attempts the request", async () => {
    // The case a blunt check would have broken. One character under the budget
    // has to be sent, not refused.
    const packed = packAtBudget(outlineChars, 11, -50);

    expect(outlineChars(packed)).toBeLessThanOrEqual(BUDGET);

    const run = await runOutlineBriefs(outlineInput(packed));

    expect(mocks.completeStructured).toHaveBeenCalledTimes(1);
    expect(run.provider).toBe("GROQ");
  });
});

describe("runSynthesis — the same check", () => {
  beforeEach(() => {
    mocks.completeStructured.mockResolvedValue(synthesisAnswer);
  });

  it("refuses an over-budget pack without calling the provider", async () => {
    const packed = packAtBudget(synthesisChars, 11, 5_000);

    await expect(runSynthesis(synthesisInput(packed))).rejects.toThrow(
      /Reduce to \d+ sources/,
    );
    expect(mocks.completeStructured).not.toHaveBeenCalled();
  });

  it("attempts a pack just under budget", async () => {
    const packed = packAtBudget(synthesisChars, 11, -50);

    const run = await runSynthesis(synthesisInput(packed));

    expect(mocks.completeStructured).toHaveBeenCalledTimes(1);
    expect(run.provider).toBe("GROQ");
  });
});

describe("a provider with no ceiling is still tried", () => {
  it("falls through to OpenRouter when only Groq is over budget", async () => {
    // This is the behaviour that must NOT change: the refusal is per provider,
    // not for the whole run. A pack Groq cannot take is still a pack OpenRouter
    // can, and the student should get their briefs.
    mocks.getOpenRouterProvider.mockReturnValue(openRouter);

    const packed = packAtBudget(outlineChars, 11, 5_000);
    const run = await runOutlineBriefs(outlineInput(packed));

    expect(run.provider).toBe("OPENROUTER");
    expect(mocks.completeStructured).toHaveBeenCalledTimes(1);
  });

  it("gives the chain's message, not the size message, on a mixed failure", async () => {
    // Groq refuses on size while OpenRouter is merely busy. Waiting genuinely
    // might fix the second, so "reduce your sources" would be the wrong advice.
    mocks.getOpenRouterProvider.mockReturnValue(openRouter);
    mocks.completeStructured.mockRejectedValue(new Error("503 upstream busy"));

    const packed = packAtBudget(outlineChars, 11, 5_000);
    let message = "";

    try {
      await runOutlineBriefs(outlineInput(packed));
    } catch (error) {
      message = (error as Error).message;
    }

    expect(message).not.toContain("Reduce to");
    expect(message).toMatch(/could not|busy/i);
  });
});

describe("the generic outline path", () => {
  it("is never refused on size, because it sends no pack", async () => {
    // A generic run carries no cards at all, so it cannot exceed a ceiling
    // regardless of how many sources the project holds.
    const packed = packAtBudget(outlineChars, 11, 5_000);

    const run = await runOutlineBriefs({
      ...outlineInput(packed),
      synthesisDigest: "",
    });

    expect(run.generic).toBe(true);
    expect(mocks.completeStructured).toHaveBeenCalledTimes(1);
  });
});
