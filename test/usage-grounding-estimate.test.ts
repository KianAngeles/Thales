import { DocumentExtractionStatus } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";

// The estimator reaches for the provider chain only to learn who runs first.
// Gemini is the configured primary on every deployment that has a key, and is
// the path whose grounding rules this file is about.
vi.mock("@/src/lib/ai/gemini/client", () => ({ isGeminiConfigured: () => true }));
vi.mock("@/src/lib/ai/providers/index", () => ({
  getGroqProvider: () => null,
  getOpenRouterProvider: () => null,
}));

import {
  estimateGeneration,
  estimatePromptGeneration,
} from "@/src/features/usage/domain/estimates";
import type { AiDocumentContext } from "@/src/lib/ai/grounding/fallback";

// What a hold is allowed to charge for.
//
// The estimate priced `extractedText` in full, always. Both send paths
// disagree with that, and in the same way: `geminiSourceText` in
// `pipelines/document-generation.ts` and `buildGeminiDocumentInput` in
// `study-partner/server/chain.ts` each attach the extraction **only when the
// PDF could not be fetched**, and cap it with `truncateGrounding` when they
// do.
//
// So for the ordinary case — a document whose PDF is in storage — the hold was
// covering ~46,000 tokens of text that is never transmitted. On a real account
// (issue: flashcards refused at 291 credits remaining) that was 67% of the
// estimate, and it put every one of the student's documents over a headroom
// they had not actually spent.
//
// The rule: the two paths are alternatives, so a hold covers the **larger** of
// them rather than their sum.

const base: AiDocumentContext = {
  title: "Hazard triage",
  notes: "",
  summary: null,
  hasPdfSource: true,
  extractionStatus: DocumentExtractionStatus.READY,
  extractedText: "x".repeat(200_000),
};

/** A 3 MB PDF that was fetched, so Gemini reads the file itself. */
const withFile: AiDocumentContext = {
  ...base,
  file: { mimeType: "application/pdf", dataBase64: "A".repeat(4_000_000) },
};

/** The same document when the download failed: the extraction is the grounding. */
const withoutFile: AiDocumentContext = { ...base, file: undefined };

describe("a hold covers what is actually sent", () => {
  it("does not price a 200k extraction that the PDF path never sends", () => {
    const estimate = estimateGeneration({
      documents: [withFile],
      structured: true,
    });

    // 200,000 chars is 50,000 tokens on its own. The PDF is guessed at 67 pages
    // at 520 tokens each, so anything near 50,000 means the text was counted too.
    expect(estimate.inputTokens).toBeLessThan(40_000);
  });

  it("caps the extraction it does price at the grounding limit", () => {
    const estimate = estimateGeneration({
      documents: [withoutFile],
      structured: true,
    });

    // truncateGrounding cuts at 80,000 chars — 20,000 tokens — so a hold that
    // priced the whole 200,000 would read far above this.
    expect(estimate.inputTokens).toBeLessThan(25_000);
  });

  it("still covers the text path when it is the larger of the two", () => {
    // A small PDF with a large extraction: the file is only a few pages, but a
    // failover to a text-only provider would send the capped extraction, and
    // the hold has to survive that.
    const smallFile: AiDocumentContext = {
      ...base,
      file: { mimeType: "application/pdf", dataBase64: "A".repeat(40_000) },
    };

    const estimate = estimateGeneration({
      documents: [smallFile],
      structured: true,
    });

    // The 80,000-char cap is 20,000 tokens; a few pages of PDF is far less.
    expect(estimate.inputTokens).toBeGreaterThanOrEqual(20_000);
  });

  it("leaves a document with no PDF and a short extraction alone", () => {
    const plain: AiDocumentContext = {
      ...base,
      hasPdfSource: false,
      file: undefined,
      extractedText: "y".repeat(4_000),
    };

    const estimate = estimateGeneration({
      documents: [plain],
      structured: true,
    });

    expect(estimate.inputTokens).toBeGreaterThan(1_000);
    expect(estimate.inputTokens).toBeLessThan(2_000);
  });
});

describe("estimatePromptGeneration — #101", () => {
  it("fits the representative synthesis run in 200 credits and covers both measured charges", () => {
    // A prompt of this size reproduces the old 275-credit hold from #126.
    const request = { promptChars: 27_000, maxOutputTokens: 8_192 };
    const previous = estimatePromptGeneration(request);
    const synthesis = estimatePromptGeneration({
      ...request,
      estimatedOutputTokens: 3_000,
    });

    expect(previous.credits).toBe(275);
    expect(synthesis.inputTokens).toBe(previous.inputTokens);
    expect(synthesis.credits).toBeGreaterThan(145);
    expect(synthesis.credits).toBeLessThanOrEqual(200);
  });

  it("holds far more for a research-sized prompt than the flat document default did", () => {
    // The R4 figures: a ~31,000-character outline request with an 8,192-token
    // ceiling, which `estimateGeneration({ documents: [] })` held at 81 credits
    // against a 189-credit charge. A research call has no documents — its
    // grounding is a pack of cards — so the flat default saw none of it.
    const flat = estimateGeneration({ documents: [], structured: true });
    const sized = estimatePromptGeneration({
      promptChars: 31_000,
      maxOutputTokens: 8_192,
    });

    expect(sized.inputTokens).toBeGreaterThan(flat.inputTokens * 20);
    expect(sized.outputTokens).toBe(flat.outputTokens * 2);
    expect(sized.credits).toBeGreaterThan(flat.credits * 3);
  });
});
