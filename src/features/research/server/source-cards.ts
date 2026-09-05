import "server-only";

import { AiProvider, DocumentExtractionStatus } from "@prisma/client";
import {
  completeStructured,
  getGroqProvider,
  getOpenRouterProvider,
  type OpenAiCompatibleProvider,
} from "@/src/lib/ai/providers/index";
import { geminiResearchModel, isGeminiConfigured } from "@/src/lib/ai/gemini/client";
import { generateGeminiResearchJson } from "@/src/lib/ai/gemini/research";
import { truncateGrounding } from "@/src/lib/ai/grounding/fallback";
import type { PreferredProvider } from "@/src/features/settings/domain/defaults";
import {
  MAX_CARD_FINDINGS,
  MAX_CARD_LIMITATIONS,
} from "@/src/features/research/domain/limits";
import { FabricatedCitationError } from "@/src/features/research/domain/question";
import {
  readSourceCard,
  type SourceCard,
} from "@/src/features/research/domain/source-card";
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
};

/** Below this there is no paper to describe, only a header and a page number. */
const MIN_USEFUL_CHARS = 400;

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
];

const STRICTER_PREFIX = [
  "IMPORTANT: a previous attempt at this task was rejected because it broke the rules below.",
  "Most likely it referred to another study, or cited an author and a year. You have one paper and no others.",
  "Describe only what is in the text below, and mention no author, no year, and no study other than this one.",
];

/**
 * The prompt, in both its forms.
 *
 * Exported because these rules are the substance of SOURCE level, and a test
 * asserting they are present is worth more than one asserting the chain
 * ordered its attempts correctly.
 */
export function buildCardPrompt(
  input: SourceCardInput,
  options: { strict: boolean },
): string {
  return [
    ...(options.strict ? STRICTER_PREFIX : []),
    "Read this paper and produce a structured card describing it.",
    "",
    "Rules:",
    ...SOURCE_RULES,
    "",
    `The paper: ${input.title}`,
    input.field ? `The student's field: ${input.field}` : null,
    "",
    "Return JSON with exactly these keys:",
    '- "objective": what this paper set out to find out, in one or two sentences.',
    '- "method": an object with "design", "sample", "instrument", "setting" and "yearOfData". Each is a short phrase, or empty if the paper does not say.',
    `- "findings": up to ${MAX_CARD_FINDINGS} of what the paper actually reports. Each has "claim" and "pageRef" — the page as printed ("p. 12", "§3.2"), or empty when the text does not show one.`,
    `- "limitations": up to ${MAX_CARD_LIMITATIONS} limitations THE PAPER STATES about itself. Not your own critique of it.`,
    // Omitted entirely rather than asked for against a guessed question: R2
    // depends on R1 only softly, and a relevance judgement against a question
    // the student has not written is worse than no judgement.
    input.researchQuestion
      ? `- "relevanceToQuestion": how this paper bears on the student's own research question, which is: ${input.researchQuestion}. Say plainly if it barely bears on it at all.`
      : '- "relevanceToQuestion": return an empty string. The student has not settled on a research question yet, so there is nothing to judge relevance against.',
    "",
    "The paper's text:",
    truncateGrounding(input.extractedText),
  ]
    .filter((line): line is string => line !== null)
    .join("\n");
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
        },
        required: ["claim", "pageRef"],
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
    const prompt = buildCardPrompt(input, { strict });
    const failures: string[] = [];

    for (const provider of providers) {
      let raw: unknown;

      try {
        raw = await completeStructured(
          provider,
          [{ role: "user", content: prompt }],
          {
            schemaName: "research_source_card",
            schema: CARD_SCHEMA,
            temperature: 0.2,
          },
        );
      } catch (error) {
        failures.push(`${provider.label}: ${toMessage(error)}`);
        continue;
      }

      const verdict = acceptCard(raw);

      if (verdict.ok) {
        return {
          value: verdict.card,
          provider: provider.id,
          model: provider.structuredModel,
          degradedGrounding: true,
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
      console.error("[research.cards] provider failures:", failures.join(" | "));

      throw new Error(
        "Every available model failed to read this source. They may all be rate limited right now — try again in a few minutes.",
      );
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
    value: verdict.card,
    provider: AiProvider.GEMINI,
    model: geminiResearchModel,
    // Gemini read the file itself, so this card is not built from a
    // degraded extraction — it is the best reading available.
    degradedGrounding: false,
  };
}
