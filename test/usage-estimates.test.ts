import { AiProvider } from "@prisma/client";
import { describe, expect, it } from "vitest";
import {
  estimateUsage,
  usagePercent,
} from "@/src/features/usage/domain/credits";

describe("usage estimates", () => {
  it("always reserves at least one credit and grows with PDF input", () => {
    const empty = estimateUsage({
      provider: AiProvider.GEMINI,
      promptChars: 0,
      maxOutputTokens: 0,
    });
    const pdf = estimateUsage({
      provider: AiProvider.GEMINI,
      promptChars: 0,
      maxOutputTokens: 0,
      pdfPages: 20,
      signals: { hasPdf: true },
    });

    expect(empty.credits).toBe(1);
    expect(pdf.inputTokens).toBeGreaterThan(empty.inputTokens);
    expect(pdf.credits).toBeGreaterThan(empty.credits);
  });

  it("uses the more exhausted allowance dial and clamps the result", () => {
    expect(
      usagePercent({
        spentCredits: 200,
        allowanceCredits: 1000,
        geminiRequests: 9,
        geminiRequestAllowance: 10,
      }),
    ).toBe(90);
    expect(
      usagePercent({
        spentCredits: 5000,
        allowanceCredits: 1000,
        geminiRequests: 0,
        geminiRequestAllowance: 10,
      }),
    ).toBe(100);
  });
});
