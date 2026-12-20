import "server-only";

import { AiProvider, DocumentExtractionStatus } from "@prisma/client";
import {
  completeStructured,
  getGroqProvider,
  getOpenRouterProvider,
  type OpenAiCompatibleProvider,
} from "@/src/lib/ai/providers/index";
import { geminiLimit } from "@/src/features/usage/server/gemini-limit";
import { geminiResearchModel, isGeminiConfigured } from "@/src/lib/ai/gemini/client";
import { generateGeminiResearchJson } from "@/src/lib/ai/gemini/research";
import {
  failureDetailsOf,
  providerChainError,
  ProviderRequestError,
  type ProviderFailure,
} from "@/src/lib/ai/provider-errors";
import {
  promptCharBudget,
  REQUEST_TOKEN_MARGIN,
} from "@/src/lib/ai/token-budget";
import type { PreferredProvider } from "@/src/features/settings/domain/defaults";
import {
  fitPaperText,
  type FittedPaperText,
} from "@/src/features/research/domain/card-text";
import {
  MAX_CARD_FINDINGS,
  MAX_CARD_LIMITATIONS,
} from "@/src/features/research/domain/limits";
import { FabricatedCitationError } from "@/src/features/research/domain/question";
import {
  readSourceCard,
  type SourceCard,
} from "@/src/features/research/domain/source-card";
import { locateFindings } from "@/src/features/research/domain/locate-findings";
import {
  skippedPartNames,
  type ReadParts,
} from "@/src/features/research/domain/read-parts";
import { findBareCitations } from "@/src/features/research/server/citation-validation";
import { toMessage } from "@/src/lib/errors";

// The map step: one call per source, over that source alone.
//
// `architecture.md` §3 is the specification, and two of its properties decide
// everything in this file.
//
// **Property 2 — cards are built from extracted text, and spend zero Gemini
// requests.** `generateSourceCardFromText` calls the cheap providers only, and
// refuses rather than reaching for Gemini when none is configured. That looks
// like a missing fallback and is the opposite: twelve papers read directly
// would be two thirds of a student's daily Gemini budget, and flashcards would
// stop working for the rest of the day. The card is marked
// `degradedGrounding` because it came from an extraction rather than the file,
// which is honest and already has UI for it.
//
// **Property 4 — who asked decides what it may spend.** A card is asked-for
// work, so it may retry, and the direct PDF read exists at all. But it is
// offered only for a source whose extraction came back `INSUFFICIENT`, only
// per source, and only after the action has said it will spend a Gemini
// request.
//
// Grounding is `SOURCE` level (`grounding-and-citations.md` §3): one paper's
// text in, anything that paper supports out, and no comparison to any other
// paper. `groundingRule()` is deliberately not used — it expresses a student's
// preference for how far a *chat reply* may stray from an attached document,
// and an "open" preference that is reasonable for a study chat would license a
// card to describe a paper using things the paper does not say.

export type SourceCardInput = {
  title: string;
  extractedText: string;
  extractionStatus: DocumentExtractionStatus;
  /** The project's saved question, when there is one. R1 is a soft dependency. */
  researchQuestion: string | null;
  field: string | null;
};

export type SourceCardRun = {
  value: SourceCard;
  provider: AiProvider;
  model: string;
  /** True when the card came from extracted text rather than the PDF itself. */
  degradedGrounding: boolean;
  /**
   * True when part of the paper was left out to fit the provider's request
   * limit, so the card describes part of a paper it did not read in full: the
   * sections it kept (`readParts` on the card), or its start and end.
   */
  partialRead: boolean;
};

/** Below this there is no paper to describe, only a header and a page number. */
const MIN_USEFUL_CHARS = 400;

/**
 * The most of a paper any card reads: `truncateGrounding`'s 80 kB ceiling, the
 * one every document prompt in the app shares. A provider with a request limit
 * gets less; this is the limit when there is none.
 */
const FULL_READ_CHARS = 80_000;

/**
 * Below this much paper a provider is not worth asking. About three pages —
 * the abstract and the opening of a method. A card from less would be a card
 * of the abstract, which the student can read themselves.
 */
const MIN_PAPER_CHARS = 8_000;

export const PARTIAL_READ_RULE =
  "- Only part of this paper is below: its middle was left out to fit, and a bracketed note marks where. Describe only the text you were given, and never guess at what the missing part says — leave a field empty rather than filling it from the gap.";

/**
 * The partial-read rule for a paper cut by section: what was left out, by
 * name, instead of "its middle". Never longer than `PARTIAL_READ_RULE`, because
 * `paperCharBudget` reserves exactly that much room for whichever is used.
 */
export function sectionReadRule(parts: ReadParts): string {
  const skipped = parts.skippedParts ?? [];
  const names = skippedPartNames(parts);
  const left =
    skipped.length === 0
      ? "some sections were shortened to fit"
      : `left out: ${names}`;
  // Longest first; each drops the least. The names go last, and only when the
  // list is too long to fit beside the instructions.
  const candidates = [
    `- Only part of this paper is below (${left}); bracketed notes mark where. Describe only the text you were given; never guess at the rest — leave a field empty instead.`,
    `- Only part of this paper is below (${left}); bracketed notes mark where. Never guess at the rest — leave a field empty instead.`,
    `- Only part of this paper is below (${left}). Never guess — leave a field empty instead.`,
    "- Only part of this paper is below. Never guess at what is missing — leave a field empty rather than filling it from the gap.",
  ];

  return candidates.find((rule) => rule.length <= PARTIAL_READ_RULE.length) ?? candidates[3];
}

/**
 * The rules that make this a description of one paper rather than a summary of
 * a field.
 *
 * Stated as prohibitions with reasons attached, for the reason the coach's are:
 * a bare "do not compare" reads to a model as a stylistic note, and the
 * student reading the card cannot tell which sentences came from the paper.
 */
const SOURCE_RULES = [
  "- You have been given ONE paper. You have not read any other paper, and no other paper is available to you here.",
  "- Never compare this paper to another, cite another, or say how its findings relate to any other study. That comparison is a later step with a different set of papers in front of it.",
  "- Never state anything this paper does not say. If it does not report a sample size, leave the field empty rather than estimating one.",
  "- Give a page anchor ONLY where the text you were given actually shows one. Never invent a page number, and never guess at one from position — a wrong anchor sends a student to the wrong paragraph and is worse than no anchor.",
  "- Leave any field empty rather than filling it with something plausible. An empty field is fixed in one keystroke; a plausible wrong one is copied into a literature review.",
  // #99. The rule above was not enough on its own: when a paper said nothing
  // about a field, the model wrote a sentence true of the whole topic, and
  // nine cards carried the same one. Naming the failure is what the model can
  // act on; "leave it empty" alone reads as optional.
  "- Every field describes THIS paper or is empty. A sentence that would be just as true of any paper on the topic is filler, not a reading — for example \"X is generally associated with Y\", \"this study contributes to the understanding of X\", \"further research is needed\". Never write one; return an empty string or an empty list instead.",
  // #123 review: a systematic review or meta-analysis has results of its own —
  // what it pooled or concluded across its studies. Those are findings; only a
  // paper that reports no result at all should come back with none.
  "- A finding is a result this paper reports: a direction, a size, a comparison, a count. For a systematic review or meta-analysis, what it concludes across the studies it reviewed IS its finding — report it with the specifics the paper gives (how many studies, the pooled estimate, the direction, how consistent), which is what separates it from filler.",
  "- \"findings\" may be an empty list, and should be when the paper reports no result at all — a protocol, a theoretical or position paper, a narrative overview that draws no conclusion of its own.",
];

const STRICTER_PREFIX = [
  "IMPORTANT: a previous attempt at this task was rejected because it broke the rules below.",
  "Most likely it referred to another study, or cited an author and a year. You have one paper and no others.",
  "Describe only what is in the text below, and mention no author, no year, and no study other than this one.",
];

export type PreparedCardPrompt = {
  prompt: string;
  fitted: FittedPaperText;
};

/**
 * The prompt, and how much of the paper made it in.
 *
 * `maxPaperChars` is the room left for the paper once everything else in the
 * prompt is counted, and it only ever shortens the read: a provider without a
 * request limit still gets no more than `FULL_READ_CHARS`.
 */
export function prepareCardPrompt(
  input: SourceCardInput,
  options: { strict: boolean; maxPaperChars?: number },
): PreparedCardPrompt {
  const fitted = fitPaperText(
    input.extractedText,
    Math.min(options.maxPaperChars ?? FULL_READ_CHARS, FULL_READ_CHARS),
  );

  const prompt = [
    ...(options.strict ? STRICTER_PREFIX : []),
    "Read this paper and produce a structured card describing it.",
    "",
    "Rules:",
    ...SOURCE_RULES,
    fitted.partialRead
      ? fitted.readParts
        ? sectionReadRule({ readParts: fitted.readParts, skippedParts: fitted.skippedParts })
        : PARTIAL_READ_RULE
      : null,
    "",
    `The paper: ${input.title}`,
    input.field ? `The student's field: ${input.field}` : null,
    "",
    "Return JSON with exactly these keys:",
    '- "objective": what this paper set out to find out, in one or two sentences.',
    '- "method": an object with "design", "sample", "instrument", "setting" and "yearOfData". Each is a short phrase, or empty if the paper does not say.',
    `- "findings": up to ${MAX_CARD_FINDINGS} of what the paper actually reports. Each has "claim", "pageRef" — the page as printed ("p. 12", "§3.2"), or empty when the text does not show one — and "quote": a short passage (8 to 40 words) copied exactly from the paper that supports the claim, or empty. Never paraphrase a quote and never invent one; if you cannot copy a supporting passage exactly, leave it empty.`,
    `- "limitations": up to ${MAX_CARD_LIMITATIONS} limitations THE PAPER STATES about itself. Not your own critique of it.`,
    // Omitted entirely rather than asked for against a guessed question: R2
    // depends on R1 only softly, and a relevance judgement against a question
    // the student has not written is worse than no judgement.
    input.researchQuestion
      ? `- "relevanceToQuestion": how this paper bears on the student's own research question, which is: ${input.researchQuestion}. Say plainly if it barely bears on it at all.`
      : '- "relevanceToQuestion": return an empty string. The student has not settled on a research question yet, so there is nothing to judge relevance against.',
    "",
    "The paper's text:",
    fitted.text,
  ]
    .filter((line): line is string => line !== null)
    .join("\n");

  return { prompt, fitted };
}

/**
 * The prompt, in both its forms.
 *
 * Exported because these rules are the substance of SOURCE level, and a test
 * asserting they are present is worth more than one asserting the chain
 * ordered its attempts correctly.
 */
export function buildCardPrompt(
  input: SourceCardInput,
  options: { strict: boolean; maxPaperChars?: number },
): string {
  return prepareCardPrompt(input, options).prompt;
}

/**
 * Room for the paper in one request to this provider, or `FULL_READ_CHARS`
 * when it has no request limit.
 *
 * The prompt around the paper is measured rather than guessed, with the
 * partial-read rule counted in: whether that rule appears depends on the
 * answer, so the budget has to leave room for it either way.
 */
export function paperCharBudget(
  input: SourceCardInput,
  options: { strict: boolean; maxRequestTokens: number | null | undefined },
): number {
  if (!options.maxRequestTokens) {
    return FULL_READ_CHARS;
  }

  const overhead =
    buildCardPrompt(
      { ...input, extractedText: "" },
      { strict: options.strict },
    ).length +
    PARTIAL_READ_RULE.length +
    1;

  return Math.max(0, promptCharBudget(options.maxRequestTokens) - overhead);
}

const CARD_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    objective: { type: "string" },
    method: {
      type: "object",
      properties: {
        design: { type: "string" },
        sample: { type: "string" },
        instrument: { type: "string" },
        setting: { type: "string" },
        yearOfData: { type: "string" },
      },
      required: ["design", "sample", "instrument", "setting", "yearOfData"],
      additionalProperties: false,
    },
    findings: {
      type: "array",
      maxItems: MAX_CARD_FINDINGS,
      items: {
        type: "object",
        properties: {
          claim: { type: "string" },
          pageRef: { type: "string" },
          quote: { type: "string" },
        },
        required: ["claim", "pageRef", "quote"],
        additionalProperties: false,
      },
    },
    limitations: {
      type: "array",
      maxItems: MAX_CARD_LIMITATIONS,
      items: { type: "string" },
    },
    relevanceToQuestion: { type: "string" },
  },
  required: [
    "objective",
    "method",
    "findings",
    "limitations",
    "relevanceToQuestion",
  ],
  additionalProperties: false,
};

/**
 * What a returned card has to survive before it is stored.
 *
 * Null means "ask again": either the shape was unusable, or the model cited
 * something. The `[Sn]` validator does not apply at this level — a card has no
 * source pack to anchor into — but §8's bare author-year backstop does, and it
 * means something specific here. At SOURCE level an author-year reference is
 * one of exactly two things: a comparison to a paper the model was not given,
 * or an invention. Neither belongs in a card.
 */
function acceptCard(
  raw: unknown,
): { ok: true; card: SourceCard } | { ok: false; citations: string[] } {
  const card = readSourceCard(raw);

  if (!card) {
    return { ok: false, citations: [] };
  }

  const citations = findBareCitations(card);

  return citations.length > 0 ? { ok: false, citations } : { ok: true, card };
}

/**
 * Fresh ids on every finding, and locations only where the locator finds the
 * quote in the stored text. Nothing the model wrote about a location or an id
 * survives: a quote it cannot back with the text is blanked. Pure code, no
 * model call. Without stored text (a card read straight from the PDF) ids are
 * set and locations stay empty.
 */
function locateCard(card: SourceCard, text: string | null): SourceCard {
  const findings = card.findings.map((finding) => ({
    ...finding,
    id: crypto.randomUUID(),
  }));

  if (!text) {
    return {
      ...card,
      findings: findings.map((finding) => ({
        ...finding,
        quote: "",
        pdfPage: null,
        section: null,
      })),
      pageCount: null,
      printedPages: {},
    };
  }

  const { pageCount, located } = locateFindings(text, findings);
  const printedPages: Record<string, string> = {};

  return {
    ...card,
    findings: findings.map((finding) => {
      const hit = located[finding.id];

      if (hit?.printedPage) {
        printedPages[finding.id] = hit.printedPage;
      }

      return {
        ...finding,
        quote: hit?.quote ?? "",
        pdfPage: hit?.pdfPage ?? null,
        section: hit?.section ?? null,
      };
    }),
    pageCount,
    printedPages,
  };
}

/** The cheap providers, in the student's preferred order. Gemini is absent. */
function cheapAttempts(preferred?: PreferredProvider) {
  const providers = [getGroqProvider(), getOpenRouterProvider()].filter(
    (entry): entry is OpenAiCompatibleProvider => Boolean(entry),
  );

  providers.sort((a, b) => {
    if (a.id === preferred) return -1;
    if (b.id === preferred) return 1;
    return 0;
  });

  return providers;
}

type CardAttempt =
  | { ok: true; raw: unknown; fitted: FittedPaperText }
  | { ok: false; error: unknown };

/**
 * One provider's try at a card, with the paper fitted to what it accepts.
 *
 * The budget is an estimate, so a 413 can still happen on a paper the
 * estimate reads wrong — dense tables, a non-English text. When it does, the
 * refusal says exactly how far over the request was, and that is used once to
 * shrink the paper and ask again. A second 413 is a real refusal. Neither one
 * spends anything: the provider rejected the request before generating.
 */
async function askForCard(
  provider: OpenAiCompatibleProvider,
  input: SourceCardInput,
  strict: boolean,
): Promise<CardAttempt> {
  let maxPaperChars = paperCharBudget(input, {
    strict,
    maxRequestTokens: provider.maxRequestTokens,
  });

  for (let resized = false; ; resized = true) {
    if (maxPaperChars < MIN_PAPER_CHARS) {
      return {
        ok: false,
        error: new ProviderRequestError(
          provider.label,
          `${provider.label} accepts too little in one request to read this paper.`,
          {
            kind: "too_large",
            status: null,
            retryAfterSeconds: null,
            tokenLimit: provider.maxRequestTokens ?? null,
            requestedTokens: null,
          },
        ),
      };
    }

    const { prompt, fitted } = prepareCardPrompt(input, { strict, maxPaperChars });

    try {
      const raw = await completeStructured(
        provider,
        [{ role: "user", content: prompt }],
        {
          schemaName: "research_source_card",
          schema: CARD_SCHEMA,
          temperature: 0.2,
        },
      );

      return { ok: true, raw, fitted };
    } catch (error) {
      const details = failureDetailsOf(error);

      if (
        !resized &&
        details.kind === "too_large" &&
        details.tokenLimit !== null &&
        details.requestedTokens !== null &&
        details.requestedTokens > details.tokenLimit
      ) {
        const overhead = prompt.length - fitted.text.length;
        const target = Math.floor(
          (prompt.length * details.tokenLimit * REQUEST_TOKEN_MARGIN) /
            details.requestedTokens,
        );
        const next = Math.min(maxPaperChars - 1, target - overhead);

        console.warn(
          `[research.cards] ${provider.label} refused ${details.requestedTokens} tokens against ${details.tokenLimit}; retrying with ${next} characters of paper instead of ${maxPaperChars}.`,
        );

        maxPaperChars = next;
        continue;
      }

      return { ok: false, error };
    }
  }
}

/** Which setting names a retired model, for the log a developer reads. */
const STRUCTURED_MODEL_SETTING: Record<string, string> = {
  Groq: "GROQ_STRUCTURED_MODEL",
  OpenRouter: "OPENROUTER_STRUCTURED_MODEL",
};

function logProviderFailures(failures: ProviderFailure[]) {
  console.error(
    "[research.cards] provider failures:",
    failures
      .map(({ label, error }) => {
        const details = failureDetailsOf(error);
        const hint =
          details.kind === "model_unavailable" && STRUCTURED_MODEL_SETTING[label]
            ? ` (set ${STRUCTURED_MODEL_SETTING[label]} to a current model)`
            : "";

        return `${label} [${details.kind}${details.status ? ` ${details.status}` : ""}]: ${toMessage(error)}${hint}`;
      })
      .join(" | "),
  );
}

/**
 * The default path: one card from extracted text, on a cheap provider.
 *
 * Retries once with the stricter prompt when the answer is unusable or cites
 * something — a card is asked-for work, and the retry costs nothing scarce.
 */
export async function generateSourceCardFromText(
  input: SourceCardInput,
  preferred?: PreferredProvider,
): Promise<SourceCardRun> {
  if (input.extractionStatus !== DocumentExtractionStatus.READY) {
    throw new Error(
      `No text could be extracted from "${input.title}", so there is nothing to build a card from. Gemini can read the PDF directly — that option is on this source, and it states what it costs.`,
    );
  }

  if (input.extractedText.trim().length < MIN_USEFUL_CHARS) {
    throw new Error(
      `Too little text came out of "${input.title}" to describe it. Gemini can read the PDF directly, which is offered on this source with its cost stated.`,
    );
  }

  const providers = cheapAttempts(preferred);

  if (providers.length === 0) {
    // Not a missing fallback. Gemini is configured or it is not, and either
    // way an ordinary card must not spend one of eighteen daily requests —
    // that is property 2, and the direct read is where a student chooses
    // otherwise, knowing the cost.
    throw new Error(
      "Source cards are built by Groq or OpenRouter so they cost no Gemini requests, and neither is configured. Add GROQ_API_KEY or OPENROUTER_API_KEY, or use the direct Gemini read on this source.",
    );
  }

  let citationExamples: string[] = [];
  let sawCitation = false;

  for (const strict of [false, true]) {
    const failures: ProviderFailure[] = [];

    for (const provider of providers) {
      const attempt = await askForCard(provider, input, strict);

      if (!attempt.ok) {
        failures.push({ label: provider.label, error: attempt.error });
        continue;
      }

      const verdict = acceptCard(attempt.raw);

      if (verdict.ok) {
        return {
          value: {
            // From the fit that answered, never from the model's own JSON.
            ...locateCard(verdict.card, input.extractedText),
            readParts: attempt.fitted.readParts,
            skippedParts: attempt.fitted.skippedParts,
          },
          provider: provider.id,
          model: provider.structuredModel,
          degradedGrounding: true,
          partialRead: attempt.fitted.partialRead,
        };
      }

      if (verdict.citations.length > 0) {
        sawCitation = true;
        citationExamples = verdict.citations;
        // §8 rule 6: a rising rate here is the signal a prompt or a provider
        // has regressed.
        console.warn(
          `[research.citations] ${provider.label} put ${verdict.citations.length} bare citation(s) in a SOURCE-level card: ${verdict.citations.join(", ")}`,
        );
      }

      // Unusable or cited: a prompt problem rather than a provider problem,
      // so the retry asks the same chain more firmly instead of rotating.
      break;
    }

    if (failures.length === providers.length) {
      logProviderFailures(failures);

      // Public, and chosen by cause: "busy, try again in 40 seconds" and "too
      // large for every provider, waiting will not help" are different
      // instructions, and the old single sentence gave the first for both.
      throw providerChainError(failures, "build a card for this source");
    }
  }

  if (sawCitation) {
    throw new FabricatedCitationError(citationExamples);
  }

  throw new Error(
    `The card for "${input.title}" could not be read, twice in a row. Nothing was saved — try again in a moment.`,
  );
}

/**
 * The opt-in path: Gemini reads the PDF itself.
 *
 * Only for a source whose extraction came back unusable, because that is the
 * only case where the cheap path cannot work at all. One attempt, no retry: on
 * the text path a retry costs nothing scarce, and here it would cost a second
 * of eighteen daily requests — the resource this whole design exists to
 * protect.
 *
 * The action is responsible for having told the student this spends a Gemini
 * request before calling it.
 */
export async function generateSourceCardFromPdf(
  input: SourceCardInput & {
    file: { mimeType: string; dataBase64: string };
  },
): Promise<SourceCardRun> {
  if (!isGeminiConfigured()) {
    throw new Error(
      "Gemini is the only model here that can read a PDF directly, and it is not configured. Add GEMINI_API_KEY to use this.",
    );
  }

  const refuseGemini = geminiLimit();

  if (refuseGemini) {
    return refuseGemini();
  }

  if (input.extractionStatus === DocumentExtractionStatus.READY) {
    throw new Error(
      `"${input.title}" extracted cleanly, so a card can be built from its text without spending a Gemini request. Use the ordinary card action.`,
    );
  }

  // No extracted text to include, which is the whole reason this path exists.
  const prompt = buildCardPrompt(
    { ...input, extractedText: "" },
    { strict: false },
  );

  const verdict = acceptCard(
    await generateGeminiResearchJson({
      prompt,
      schema: CARD_SCHEMA,
      temperature: 0.2,
      file: input.file,
    }),
  );

  if (!verdict.ok) {
    if (verdict.citations.length > 0) {
      console.warn(
        `[research.citations] Gemini put ${verdict.citations.length} bare citation(s) in a SOURCE-level card: ${verdict.citations.join(", ")}`,
      );

      throw new FabricatedCitationError(verdict.citations);
    }

    throw new Error(
      `Gemini's card for "${input.title}" could not be read. The request was spent; nothing was saved.`,
    );
  }

  return {
    value: {
      ...locateCard(verdict.card, null),
      readParts: null,
      skippedParts: null,
    },
    provider: AiProvider.GEMINI,
    model: geminiResearchModel,
    // Gemini read the file itself, so this card is not built from a
    // degraded extraction — it is the best reading available.
    degradedGrounding: false,
    // The whole file went to Gemini; nothing was trimmed to fit.
    partialRead: false,
  };
}
