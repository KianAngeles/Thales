import { beforeEach, describe, expect, it, vi } from "vitest";
import { DocumentExtractionStatus } from "@prisma/client";

// server/metadata-extraction.ts — optional, and never in the way.
//
// §5: "one cheap text call over the first ~2 pages of extracted text. Optional
// — skip entirely if a title can be taken from the PDF metadata block, and
// never block the upload on it."
//
// Every test that matters here is a negative one. The upload is the thing the
// student asked for; this is a nicety layered on top, and a nicety that can
// fail an upload, spend an allowance nobody asked to spend, or write a
// confident wrong citation is worse than no nicety at all.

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

import { extractSourceMetadata } from "@/src/features/research/server/metadata-extraction";

const groq = {
  id: "GROQ",
  label: "Groq",
  endpoint: "https://example.invalid",
  structuredModel: "groq-test",
};

const extractedText = `# Teacher workload and burnout

A. Reyes, B. Santos
Philippine Journal of Education, 2019

## Abstract
We surveyed 412 teachers across fourteen schools...`.repeat(4);

const answer = {
  title: "Teacher workload and burnout",
  authors: [{ family: "Reyes", given: "A." }],
  year: 2019,
  publication: "Philippine Journal of Education",
  doi: "10.1234/pje.2019.5",
};

function input(overrides: Record<string, unknown> = {}) {
  return {
    extractedText,
    extractionStatus: DocumentExtractionStatus.READY,
    fileNameTitle: "scan-0012",
    embeddedTitle: null,
    ...overrides,
  };
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) {
    mock.mockReset();
  }
  mocks.isGeminiConfigured.mockReturnValue(true);
  mocks.getGroqProvider.mockReturnValue(groq);
  mocks.getOpenRouterProvider.mockReturnValue(null);
  mocks.completeStructured.mockResolvedValue(answer);
});

describe("refusals that must not reach a provider", () => {
  it("makes no call when no provider is configured", async () => {
    mocks.getGroqProvider.mockReturnValue(null);
    mocks.getOpenRouterProvider.mockReturnValue(null);

    const result = await extractSourceMetadata(input());

    expect(result).toBeNull();
    expect(mocks.completeStructured).not.toHaveBeenCalled();
    expect(mocks.generateGeminiResearchJson).not.toHaveBeenCalled();
  });

  it("makes no call for a scanned PDF", async () => {
    // There is nothing to read. Asking a model to name the authors of an
    // empty string invites it to invent some, and an invented citation is
    // the one error a student cannot catch.
    const result = await extractSourceMetadata(
      input({
        extractionStatus: DocumentExtractionStatus.INSUFFICIENT,
        extractedText: "",
      }),
    );

    expect(result).toBeNull();
    expect(mocks.completeStructured).not.toHaveBeenCalled();
  });

  it("makes no call when the extraction failed", async () => {
    const result = await extractSourceMetadata(
      input({ extractionStatus: DocumentExtractionStatus.FAILED, extractedText: "" }),
    );

    expect(result).toBeNull();
    expect(mocks.completeStructured).not.toHaveBeenCalled();
  });

  it("makes no call when the extraction is too short to carry a title page", async () => {
    const result = await extractSourceMetadata(input({ extractedText: "Page 1" }));

    expect(result).toBeNull();
    expect(mocks.completeStructured).not.toHaveBeenCalled();
  });

  it("makes no call when the PDF already told us its title", async () => {
    // §5 says skip entirely if a title can be taken from the PDF metadata
    // block. A request the student did not ask for, answering a question we
    // already know, is the easiest generation in the app not to make.
    const result = await extractSourceMetadata(
      input({ embeddedTitle: "Teacher workload and burnout" }),
    );

    expect(result).toBeNull();
    expect(mocks.completeStructured).not.toHaveBeenCalled();
  });

  it("still calls when the embedded title is filename noise", async () => {
    // Acrobat leaves "Microsoft Word - final draft.docx" in the metadata
    // block constantly. That is not a title.
    await extractSourceMetadata(
      input({ embeddedTitle: "Microsoft Word - final draft.docx" }),
    );

    expect(mocks.completeStructured).toHaveBeenCalledTimes(1);
  });
});

describe("never spending a Gemini request", () => {
  it("does not use Gemini even when it is configured and preferred", async () => {
    // The coach includes Gemini so a student's preferred-provider setting is
    // honoured for something they asked for. Nobody asks for metadata
    // extraction — it happens behind an upload — and Gemini's 18 daily
    // requests are the scarcest thing in the app (§12, risk 1).
    mocks.isGeminiConfigured.mockReturnValue(true);

    await extractSourceMetadata(input(), "GEMINI");

    expect(mocks.generateGeminiResearchJson).not.toHaveBeenCalled();
    expect(mocks.completeStructured).toHaveBeenCalledTimes(1);
  });

  it("returns nothing rather than falling back to Gemini", async () => {
    mocks.getGroqProvider.mockReturnValue(null);
    mocks.getOpenRouterProvider.mockReturnValue(null);
    mocks.isGeminiConfigured.mockReturnValue(true);

    expect(await extractSourceMetadata(input())).toBeNull();
    expect(mocks.generateGeminiResearchJson).not.toHaveBeenCalled();
  });
});

describe("when the provider lets it down", () => {
  it("throws when the provider fails, so the student isn't charged for it", async () => {
    // Null means the AI read the paper and found nothing, which is charged.
    mocks.completeStructured.mockRejectedValue(new Error("rate limited"));

    await expect(extractSourceMetadata(input())).rejects.toThrow("rate limited");
  });

  it("returns null when the provider answers with nonsense", async () => {
    mocks.completeStructured.mockResolvedValue({ nope: true });

    await expect(extractSourceMetadata(input())).resolves.toBeNull();
  });

  it("does not retry — one cheap call, or nothing", async () => {
    // The card generation path retries because the student asked for a card
    // and is waiting on it. This one is speculative, and a second call is a
    // second charge against an allowance for something nobody requested.
    mocks.completeStructured.mockRejectedValue(new Error("rate limited"));

    await expect(extractSourceMetadata(input())).rejects.toThrow();

    expect(mocks.completeStructured).toHaveBeenCalledTimes(1);
  });
});

describe("what comes back", () => {
  it("reads the fields it recognises", async () => {
    const result = await extractSourceMetadata(input());

    expect(result?.title).toBe(answer.title);
    expect(result?.authors).toEqual([{ family: "Reyes", given: "A." }]);
    expect(result?.year).toBe(2019);
    expect(result?.publication).toBe(answer.publication);
  });

  it("is never trusted — metadataVerified stays false", async () => {
    // "Auto-extracted metadata is never silently trusted." The reference list
    // renders it as unconfirmed until a human confirms it, because a wrong
    // auto-filled citation is worse than a blank one.
    const result = await extractSourceMetadata(input());

    expect(result?.metadataVerified).toBe(false);
  });

  it("drops a year the model invented out of range", async () => {
    mocks.completeStructured.mockResolvedValue({ ...answer, year: 12019 });

    expect((await extractSourceMetadata(input()))?.year).toBeNull();
  });

  it("returns null when it could not even find a title", async () => {
    // Authors and a year with no title is not a citation, and half a
    // citation auto-filled into the form is worse than an empty form.
    mocks.completeStructured.mockResolvedValue({ ...answer, title: "   " });

    expect(await extractSourceMetadata(input())).toBeNull();
  });

  it("sends only the opening of the paper, not the whole extraction", async () => {
    // §5: the first ~2 pages. The rest of a 40-page PDF is cost with no
    // information — a title page is at the front or it is nowhere.
    await extractSourceMetadata(input({ extractedText: "x".repeat(200_000) }));

    const [, messages] = mocks.completeStructured.mock.calls[0];
    const prompt = String(messages[0].content);

    expect(prompt.length).toBeLessThan(20_000);
  });
});
