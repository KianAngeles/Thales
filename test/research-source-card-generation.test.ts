import { beforeEach, describe, expect, it, vi } from "vitest";
import { DocumentExtractionStatus } from "@prisma/client";

// R2-8 and R2-9: the map step. One call per source, over that source alone.
//
// architecture.md §3 property 2 is the load-bearing one here — cards are built
// from extracted text and spend **zero** Gemini requests — and property 4 says
// why the direct PDF read is opt-in rather than automatic. Most of these tests
// are about what the default path refuses to do.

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
  buildCardPrompt,
  generateSourceCardFromPdf,
  generateSourceCardFromText,
} from "@/src/features/research/server/source-cards";
import { FabricatedCitationError } from "@/src/features/research/domain/question";

const groq = {
  id: "GROQ",
  label: "Groq",
  endpoint: "https://example.invalid",
  structuredModel: "groq-test",
};

const extractedText = `# Teacher workload and burnout

## Method
We surveyed 412 teachers across fourteen schools in Region IV-A.

## Results
Workload correlated with emotional exhaustion.`.repeat(6);

const input = {
  title: "Teacher workload and burnout",
  extractedText,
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
  findings: [
    { claim: "Workload correlated with exhaustion.", pageRef: "p. 12" },
  ],
  limitations: ["Single region."],
  relevanceToQuestion: "Measures the outcome this project asks about.",
};

beforeEach(() => {
  for (const mock of Object.values(mocks)) {
    mock.mockReset();
  }
  mocks.isGeminiConfigured.mockReturnValue(true);
  mocks.getGroqProvider.mockReturnValue(groq);
  mocks.getOpenRouterProvider.mockReturnValue(null);
  mocks.completeStructured.mockResolvedValue(answer);
  mocks.generateGeminiResearchJson.mockResolvedValue(answer);
});

describe("the prompt", () => {
  it("forbids comparing this paper to any other", () => {
    // SOURCE level, §3: "Anything that source supports, with a page anchor"
    // and "Must not: compare across papers". A card that reaches for a second
    // paper is doing the reduce step's job with one paper's context.
    const prompt = buildCardPrompt(input, { strict: false });

    expect(prompt).toMatch(/compar|other (paper|stud)/i);
    expect(prompt).toMatch(/never|must not|do not/i);
  });

  it("forbids inventing a page anchor", () => {
    const prompt = buildCardPrompt(input, { strict: false });

    expect(prompt).toMatch(/page/i);
    expect(prompt).toMatch(/invent|make up|only if|leave (it )?(empty|blank)/i);
  });

  it("names filler and refuses it, rather than only asking for empty fields (#99)", () => {
    // "Leave any field empty" alone did not stop a sentence true of the whole
    // topic landing in nine cards. The prompt names that failure.
    const prompt = buildCardPrompt(input, { strict: false });

    expect(prompt).toMatch(/just as true of any paper on the topic/);
    expect(prompt).toMatch(/filler/);
  });

  it("says an empty findings list is a valid answer (#99)", () => {
    expect(buildCardPrompt(input, { strict: false })).toMatch(
      /"findings" may be an empty list/,
    );
  });

  it("keeps a review's own conclusions as findings, not filler (#123 review)", () => {
    // A meta-analysis's pooled result is its primary finding. Telling the
    // model reviews have no results would empty exactly the cards a synthesis
    // leans on hardest.
    const prompt = buildCardPrompt(input, { strict: false });

    expect(prompt).toMatch(/systematic review or meta-analysis/);
    expect(prompt).toMatch(/IS its finding/);
    expect(prompt).not.toMatch(/across the studies reviewed"/);
    expect(prompt).not.toMatch(/no result[s]?[^.]*— a review/);
  });

  it("asks for relevance to the project's own question", () => {
    expect(buildCardPrompt(input, { strict: false })).toContain(
      "How does workload relate to burnout?",
    );
  });

  it("asks for no relevance judgement when there is no question", () => {
    // R2 depends on R1 only softly. The key stays in the prompt because the
    // schema requires it; what must not appear is a question to judge against.
    // Asserting the key was absent tested the schema, not the degradation.
    const prompt = buildCardPrompt(
      { ...input, researchQuestion: null },
      { strict: false },
    );

    expect(prompt).not.toContain("How does workload relate to burnout?");
    expect(prompt).toMatch(/empty string|has not settled/i);
  });

  it("says more on the retry than it did the first time", () => {
    expect(buildCardPrompt(input, { strict: true }).length).toBeGreaterThan(
      buildCardPrompt(input, { strict: false }).length,
    );
  });
});

describe("the default path spends no Gemini request", () => {
  it("uses a cheap provider even when Gemini is configured and preferred", async () => {
    // architecture.md §3 property 2. This is the decision that keeps the
    // eighteen daily requests intact, and it is not an optimisation.
    const run = await generateSourceCardFromText(input, "GEMINI");

    expect(mocks.generateGeminiResearchJson).not.toHaveBeenCalled();
    expect(mocks.completeStructured).toHaveBeenCalledTimes(1);
    expect(run.provider).toBe("GROQ");
  });

  it("marks the card as built from extracted text", async () => {
    // cardDegradedGrounding is honest rather than apologetic: the card was
    // built from an extraction, not from the PDF, and the UI says so.
    const run = await generateSourceCardFromText(input);

    expect(run.degradedGrounding).toBe(true);
  });

  it("refuses rather than reaching for Gemini when no cheap provider exists", async () => {
    mocks.getGroqProvider.mockReturnValue(null);
    mocks.getOpenRouterProvider.mockReturnValue(null);
    mocks.isGeminiConfigured.mockReturnValue(true);

    await expect(generateSourceCardFromText(input)).rejects.toThrow();
    expect(mocks.generateGeminiResearchJson).not.toHaveBeenCalled();
  });

  it("falls through to the next cheap provider before giving up", async () => {
    mocks.getOpenRouterProvider.mockReturnValue({
      id: "OPENROUTER",
      label: "OpenRouter",
      endpoint: "https://example.invalid",
      structuredModel: "or-test",
    });
    mocks.completeStructured
      .mockRejectedValueOnce(new Error("groq is rate limited"))
      .mockResolvedValueOnce(answer);

    expect((await generateSourceCardFromText(input)).provider).toBe("OPENROUTER");
  });
});

describe("a source with nothing readable", () => {
  it("makes no provider call at all for an INSUFFICIENT extraction", async () => {
    // The refusal §5 asks for. A scanned PDF has no text to map, and asking a
    // model to describe an empty string invites it to invent a paper.
    await expect(
      generateSourceCardFromText({
        ...input,
        extractionStatus: DocumentExtractionStatus.INSUFFICIENT,
        extractedText: "",
      }),
    ).rejects.toThrow();

    expect(mocks.completeStructured).not.toHaveBeenCalled();
    expect(mocks.generateGeminiResearchJson).not.toHaveBeenCalled();
  });

  it("points at the direct read rather than just refusing", async () => {
    // There is something the student can do about it, and the refusal should
    // say so — that is the whole reason the opt-in path exists.
    await expect(
      generateSourceCardFromText({
        ...input,
        extractionStatus: DocumentExtractionStatus.INSUFFICIENT,
        extractedText: "",
      }),
    ).rejects.toThrow(/Gemini/i);
  });

  it("makes no call when the extraction failed outright", async () => {
    await expect(
      generateSourceCardFromText({
        ...input,
        extractionStatus: DocumentExtractionStatus.FAILED,
        extractedText: "",
      }),
    ).rejects.toThrow();

    expect(mocks.completeStructured).not.toHaveBeenCalled();
  });

  it("makes no call while the extraction is still running", async () => {
    await expect(
      generateSourceCardFromText({
        ...input,
        extractionStatus: DocumentExtractionStatus.PENDING,
        extractedText: "",
      }),
    ).rejects.toThrow();

    expect(mocks.completeStructured).not.toHaveBeenCalled();
  });
});

describe("the Gemini direct read", () => {
  const pdfInput = {
    ...input,
    extractionStatus: DocumentExtractionStatus.INSUFFICIENT,
    extractedText: "",
    file: { mimeType: "application/pdf", dataBase64: "JVBERi0=" },
  };

  it("reads the PDF itself and is not degraded", async () => {
    const run = await generateSourceCardFromPdf(pdfInput);

    expect(mocks.generateGeminiResearchJson).toHaveBeenCalledTimes(1);
    expect(run.provider).toBe("GEMINI");
    expect(run.degradedGrounding).toBe(false);
  });

  it("names the model Google says answered", async () => {
    mocks.generateGeminiResearchJson.mockImplementation(async ({ onAnswer }) => { onAnswer?.("gemini-3.5-flash-lite"); return answer; });
    expect((await generateSourceCardFromPdf(pdfInput)).model).toBe("gemini-3.5-flash-lite");
  });

  it("sends the file, which is the entire point of spending the request", async () => {
    await generateSourceCardFromPdf(pdfInput);

    const [call] = mocks.generateGeminiResearchJson.mock.calls;
    expect(call[0].file).toEqual(pdfInput.file);
  });

  it("refuses when Gemini is not configured, without calling anything", async () => {
    mocks.isGeminiConfigured.mockReturnValue(false);

    await expect(generateSourceCardFromPdf(pdfInput)).rejects.toThrow();
    expect(mocks.generateGeminiResearchJson).not.toHaveBeenCalled();
  });

  it("refuses for a source whose extraction was fine", async () => {
    // The escape hatch is for sources that need it. Offering it for a paper
    // that extracted cleanly would spend a scarce request to answer a
    // question the cheap providers already answer.
    await expect(
      generateSourceCardFromPdf({
        ...pdfInput,
        extractionStatus: DocumentExtractionStatus.READY,
        extractedText,
      }),
    ).rejects.toThrow();

    expect(mocks.generateGeminiResearchJson).not.toHaveBeenCalled();
  });

  it("does not retry — a second Gemini request is a second daily request", async () => {
    // The text path retries once because a retry there costs nothing scarce.
    // Here it costs the resource the whole design protects.
    mocks.generateGeminiResearchJson.mockResolvedValue({ nonsense: true });

    await expect(generateSourceCardFromPdf(pdfInput)).rejects.toThrow();
    expect(mocks.generateGeminiResearchJson).toHaveBeenCalledTimes(1);
  });
});

describe("the bare author-year backstop", () => {
  const cited = {
    ...answer,
    findings: [
      { claim: "Consistent with Reyes et al. (2021).", pageRef: "p. 12" },
    ],
  };

  it("rejects a card that cites another paper and retries once", async () => {
    // At SOURCE level an author-year reference is one of two things: a
    // comparison to a paper the model was not given, or an invention. The
    // card has one paper's text and may describe that paper only.
    mocks.completeStructured
      .mockResolvedValueOnce(cited)
      .mockResolvedValueOnce(answer);

    const run = await generateSourceCardFromText(input);

    expect(mocks.completeStructured).toHaveBeenCalledTimes(2);
    expect(run.value.findings[0].claim).toBe(answer.findings[0].claim);
  });

  it("fails rather than shipping a citation that survived the retry", async () => {
    mocks.completeStructured.mockResolvedValue(cited);

    await expect(generateSourceCardFromText(input)).rejects.toThrow(
      FabricatedCitationError,
    );
    expect(mocks.completeStructured).toHaveBeenCalledTimes(2);
  });
});

describe("the student's page", () => {
  it("cannot be set by the model", async () => {
    mocks.completeStructured.mockResolvedValue({
      ...answer,
      findings: [{ claim: "Workload correlated with exhaustion.", pageRef: "p. 12", typedPage: "p. 99" }],
    });

    const run = await generateSourceCardFromText(input);

    expect(run.value.findings[0].typedPage).toBeUndefined();
  });
});

describe("unusable output", () => {
  it("retries once, then succeeds if the second attempt is readable", async () => {
    mocks.completeStructured
      .mockResolvedValueOnce({ nonsense: true })
      .mockResolvedValueOnce(answer);

    const run = await generateSourceCardFromText(input);

    expect(run.value.objective).toBe(answer.objective);
    expect(mocks.completeStructured).toHaveBeenCalledTimes(2);
  });

  it("fails honestly after the retry", async () => {
    mocks.completeStructured.mockResolvedValue({ nonsense: true });

    await expect(generateSourceCardFromText(input)).rejects.toThrow();
    expect(mocks.completeStructured).toHaveBeenCalledTimes(2);
  });

  it("keeps a card whose page anchors are missing", async () => {
    // Anchors are preserved where the extraction had them and never invented,
    // so a card without them is a normal card, not a failure.
    mocks.completeStructured.mockResolvedValue({
      ...answer,
      findings: [{ claim: "Workload correlated with exhaustion." }],
    });

    const run = await generateSourceCardFromText(input);

    expect(run.value.findings).toEqual([
      {
        claim: "Workload correlated with exhaustion.",
        pageRef: "",
        id: expect.any(String),
        quote: "",
        pdfPage: null,
        section: null,
      },
    ]);
  });
});

describe("how much of the paper is sent", () => {
  it("stays inside the grounding ceiling", async () => {
    await generateSourceCardFromText({
      ...input,
      extractedText: "x".repeat(500_000),
    });

    const [, messages] = mocks.completeStructured.mock.calls[0];
    expect(String(messages[0].content).length).toBeLessThan(90_000);
  });
});

describe("finding locations", () => {
  const sentence =
    "Workload correlated strongly with emotional exhaustion among the surveyed secondary school teachers";
  const pagedText = `[Page 1]\n${"Introduction and background to the study of teachers. ".repeat(10)}\n[Page 2]\n${"Method details on the sample of teachers. ".repeat(10)}\n[Page 3]\n${sentence} in every region.\n${"Further discussion. ".repeat(20)}`;
  const withQuote = (quote: string) => ({
    ...answer,
    findings: [{ claim: "Workload correlated.", pageRef: "", quote }],
  });

  it("asks for a quote in the prompt and requires it in the schema", async () => {
    expect(buildCardPrompt(input, { strict: false })).toMatch(/"quote"/);

    await generateSourceCardFromText(input);
    const schema = mocks.completeStructured.mock.calls[0][2].schema;

    expect(schema.properties.findings.items.required).toEqual(["claim", "pageRef", "quote"]);
    expect(schema.properties.findings.items.properties.quote).toEqual({ type: "string" });
  });

  it("stores the page of a quote found in the stored text, and gives it an id", async () => {
    mocks.completeStructured.mockResolvedValue(withQuote(sentence));

    const run = await generateSourceCardFromText({ ...input, extractedText: pagedText });
    const [finding] = run.value.findings;

    expect(finding.pdfPage).toBe(3);
    expect(finding.quote).toBe(sentence);
    expect(finding.id).toBeTruthy();
    expect(run.value.pageCount).toBe(3);
  });

  it("blanks a quote that is not in the text", async () => {
    mocks.completeStructured.mockResolvedValue(
      withQuote("A sentence the paper never contains anywhere at all in it"),
    );

    const run = await generateSourceCardFromText({ ...input, extractedText: pagedText });
    const [finding] = run.value.findings;

    expect(finding).toMatchObject({ quote: "", pdfPage: null, section: null });
    expect(finding.id).toBeTruthy();
  });

  it("never trusts a page the model wrote", async () => {
    mocks.completeStructured.mockResolvedValue({
      ...answer,
      findings: [
        { claim: "C", pageRef: "", quote: "not in the paper at all anywhere here", pdfPage: 2, id: "model-id" },
      ],
    });

    const run = await generateSourceCardFromText({ ...input, extractedText: pagedText });

    expect(run.value.findings[0].pdfPage).toBeNull();
    expect(run.value.findings[0].id).not.toBe("model-id");
  });

  it("gives every finding a distinct id", async () => {
    mocks.completeStructured.mockResolvedValue({
      ...answer,
      findings: [
        { claim: "One.", pageRef: "", quote: "" },
        { claim: "Two.", pageRef: "", quote: "" },
      ],
    });

    const run = await generateSourceCardFromText(input);
    const ids = run.value.findings.map((f) => f.id);

    expect(new Set(ids).size).toBe(2);
    expect(ids.every(Boolean)).toBe(true);
  });

  it("assigns ids and leaves locations null for a card read straight from a PDF", async () => {
    mocks.generateGeminiResearchJson.mockResolvedValue(withQuote(sentence));

    const run = await generateSourceCardFromPdf({
      ...input,
      extractionStatus: DocumentExtractionStatus.INSUFFICIENT,
      extractedText: "",
      file: { mimeType: "application/pdf", dataBase64: "JVBERi0=" },
    });
    const [finding] = run.value.findings;

    expect(finding.id).toBeTruthy();
    expect(finding).toMatchObject({ quote: "", pdfPage: null, section: null });
    expect(run.value.pageCount).toBeNull();
  });

  it("adds no model call for locating", async () => {
    mocks.completeStructured.mockResolvedValue(withQuote(sentence));

    await generateSourceCardFromText({ ...input, extractedText: pagedText });

    expect(mocks.completeStructured).toHaveBeenCalledTimes(1);
  });
});
