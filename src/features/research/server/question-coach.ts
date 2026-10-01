import "server-only";

import { AiProvider, type ResearchLevel, type ResearchPaperType } from "@prisma/client";
import {
  completeStructured,
  getGroqProvider,
  getOpenRouterProvider,
  type OpenAiCompatibleProvider,
} from "@/src/lib/ai/providers/index";
import { geminiResearchModel, isGeminiConfigured } from "@/src/lib/ai/gemini/client";
import { generateGeminiResearchJson } from "@/src/lib/ai/gemini/research";
import { orderAttemptsByPreference } from "@/src/lib/ai/provider-order";
import type { PreferredProvider } from "@/src/features/settings/domain/defaults";
import {
  RESEARCH_LEVEL_LABELS,
  RESEARCH_PAPER_TYPE_LABELS,
} from "@/src/features/research/domain/labels";
import {
  MAX_QUESTION_CANDIDATES,
  MAX_SUB_QUESTIONS_HINT,
  FabricatedCitationError,
  MIN_QUESTION_CANDIDATES,
  parseCoachResponse,
  type QuestionCoachResult,
} from "@/src/features/research/domain/question";
import { findBareCitations } from "@/src/features/research/server/citation-validation";
import { toMessage } from "@/src/lib/errors";

// The question coach: one ADVICE-level call, no document, no sources.
//
// ADVICE is defined in docs/research/grounding-and-citations.md §3 as the level
// with *nothing* in context but project metadata — field, level, paper type.
// §3 also names it "the mode most likely to drift into confident
// field-specific claims", which is the whole reason this module is shaped the
// way it is: the prompt forbids empirical claims and citations, and the
// backstop below checks whether the model listened rather than trusting it.

export type QuestionCoachInput = {
  topic: string;
  field: string | null;
  paperType: ResearchPaperType;
  level: ResearchLevel;
};

export type CoachRun = {
  value: QuestionCoachResult;
  provider: AiProvider;
  model: string;
};

/**
 * The rules that make this ADVICE rather than a literature review.
 *
 * Stated as prohibitions with a reason attached, because a bare "do not cite"
 * reads to a model as a formatting note. The student cannot check a claim
 * about their field — that is what they came here to learn — so a confident
 * sentence about "the literature" is worse than no sentence at all.
 */
const ADVICE_RULES = [
  "- You have NOT read any papers. No sources, abstracts, or literature are available to you in this conversation.",
  "- Never cite anything. No author-year references, no titles, no journals, no DOIs, no invented studies. Not even as an example.",
  "- Never state what the literature says, what researchers have found, what the consensus is, or what any study reported.",
  "- Never make an empirical claim about the student's field — no statistics, no prevalence, no established effects.",
  "- Do give process guidance: what makes a question answerable, measurable, and narrow enough to finish in one term.",
  "- Judge feasibility by what one student can realistically collect, access, and analyse alone.",
];

const STRICTER_PREFIX = [
  "IMPORTANT: a previous attempt at this task was rejected because it broke the rules below.",
  "Most likely it cited a source or asserted a finding. You have read nothing and know of no studies.",
  "Write only about how to shape the question. Mention no author, no year, no study, and no finding.",
];

const RESPONSE_SHAPE = [
  "Return JSON with exactly these keys:",
  '- "critique": one paragraph on what is wrong with the topic as stated — what is too broad, what is not measurable, what one student cannot feasibly do in one term.',
  `- "candidates": ${MIN_QUESTION_CANDIDATES}-${MAX_QUESTION_CANDIDATES} sharper research questions. Each has "question", "tradeOff" (what this framing gains and what it gives up), and "feasibility" (exactly "STRONG", "MODERATE", or "WEAK").`,
  '- "warnings": short notes about data a student is unlikely to be able to reach. Empty array if none.',
];

/**
 * The prompt, in both its forms.
 *
 * Exported because the rules above are the substance of this phase and a test
 * asserting they are present is worth more than one asserting the chain
 * ordered its attempts correctly.
 */
export function buildCoachPrompt(
  input: QuestionCoachInput,
  options: { strict: boolean },
): string {
  return [
    ...(options.strict ? STRICTER_PREFIX : []),
    "You are helping a student turn a vague topic into a research question they can actually answer.",
    "Interrogate the topic. Do not answer it.",
    "",
    "Rules:",
    ...ADVICE_RULES,
    "",
    "The project:",
    `- Topic, in the student's words: ${input.topic}`,
    `- Paper type: ${RESEARCH_PAPER_TYPE_LABELS[input.paperType]}`,
    `- Level: ${RESEARCH_LEVEL_LABELS[input.level]}`,
    input.field
      ? `- Field: ${input.field}`
      : "- Field: not stated. Keep the guidance general rather than guessing.",
    "",
    ...RESPONSE_SHAPE,
    "",
    `Write for a ${RESEARCH_LEVEL_LABELS[input.level].toLowerCase()} student. Be direct and specific about the topic in front of you; generic advice is worthless here.`,
    `Aim the sub-question count they will need later at ${MAX_SUB_QUESTIONS_HINT}.`,
  ].join("\n");
}

/** The answer ceiling every coach request runs under, on every provider. */
const COACH_MAX_OUTPUT_TOKENS = 4_096;

/**
 * What the coach's hold should price (#101): the stricter prompt, which is the
 * longer of the two a run can send, and the answer ceiling. The prompt is
 * project metadata and rules only, but those rules alone run past the flat
 * 1,200 characters the hold used to assume.
 */
export function coachRequestSize(input: QuestionCoachInput) {
  return {
    promptChars: buildCoachPrompt(input, { strict: true }).length,
    maxOutputTokens: COACH_MAX_OUTPUT_TOKENS,
  };
}

/** The structured-output contract, in the one dialect both provider families take. */
const COACH_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    critique: { type: "string" },
    candidates: {
      type: "array",
      minItems: MIN_QUESTION_CANDIDATES,
      maxItems: MAX_QUESTION_CANDIDATES,
      items: {
        type: "object",
        properties: {
          question: { type: "string" },
          tradeOff: { type: "string" },
          feasibility: { type: "string", enum: ["STRONG", "MODERATE", "WEAK"] },
        },
        required: ["question", "tradeOff", "feasibility"],
        additionalProperties: false,
      },
    },
    warnings: { type: "array", items: { type: "string" } },
  },
  required: ["critique", "candidates", "warnings"],
  additionalProperties: false,
};

type Attempt = {
  provider: AiProvider;
  label: string;
  model: string;
  run: (prompt: string) => Promise<unknown>;
};

function buildAttempts(): Attempt[] {
  const attempts: Attempt[] = [];

  // Gemini is included rather than skipped. It costs one text request against
  // the daily cap that risk 1 in §12 warns about, and the coach genuinely does
  // not need it — but excluding it would silently ignore a student who set
  // Gemini as their preferred provider, which reads as a bug rather than a
  // budget decision.
  if (isGeminiConfigured()) {
    attempts.push({
      provider: AiProvider.GEMINI,
      label: "Gemini",
      model: geminiResearchModel,
      run: (prompt) =>
        generateGeminiResearchJson({
          prompt,
          schema: COACH_SCHEMA,
          temperature: 0.5,
          // The ceiling the hold priced (#101). Without it Gemini answers up
          // to its model default, well past what was reserved.
          maxOutputTokens: COACH_MAX_OUTPUT_TOKENS,
        }),
    });
  }

  for (const provider of [getGroqProvider(), getOpenRouterProvider()].filter(
    (entry): entry is OpenAiCompatibleProvider => Boolean(entry),
  )) {
    attempts.push({
      provider: provider.id,
      label: provider.label,
      model: provider.structuredModel,
      run: (prompt) =>
        completeStructured(provider, [{ role: "user", content: prompt }], {
          schemaName: "research_question_coach",
          schema: COACH_SCHEMA,
          temperature: 0.5,
          maxTokens: COACH_MAX_OUTPUT_TOKENS,
        }),
    });
  }

  return attempts;
}

/**
 * One coach run: the chain, the parse, and the backstop.
 *
 * The retry is deliberately outside the provider loop. A response that cites
 * or fails to parse is a *prompt* problem, not a provider problem — the same
 * provider asked more firmly is the cheapest thing that might work, and
 * rotating providers instead would burn the allowance on a question that was
 * never asked properly.
 */
export async function runQuestionCoach(
  input: QuestionCoachInput,
  preferredProvider?: PreferredProvider,
): Promise<CoachRun> {
  const attempts = orderAttemptsByPreference(buildAttempts(), preferredProvider);

  if (attempts.length === 0) {
    throw new Error(
      "No AI provider is configured yet. Add GEMINI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY before running the coach.",
    );
  }

  let lastRejection: "unparseable" | "citation" = "unparseable";
  let citationExamples: string[] = [];

  for (const strict of [false, true]) {
    const prompt = buildCoachPrompt(input, { strict });
    const failures: string[] = [];

    for (const attempt of attempts) {
      let raw: unknown;

      try {
        raw = await attempt.run(prompt);
      } catch (error) {
        failures.push(`${attempt.label}: ${toMessage(error)}`);
        continue;
      }

      const parsed = parseCoachResponse(raw);

      if (!parsed) {
        lastRejection = "unparseable";
        console.warn(
          `[research.coach] ${attempt.label} returned an unusable shape — retrying with the stricter prompt.`,
        );
        break;
      }

      // Rule 5 of §8. Checked after parsing so the scan covers exactly what
      // would have been shown, and before returning so nothing cited ever
      // reaches the student.
      const citations = findBareCitations(parsed);

      if (citations.length > 0) {
        lastRejection = "citation";
        citationExamples = citations;
        // Logged per §8's rule 6: a rising rate here is the signal that a
        // prompt or a provider has regressed.
        console.warn(
          `[research.citations] ${attempt.label} produced ${citations.length} bare citation(s) at ADVICE level: ${citations.join(", ")}`,
        );
        break;
      }

      return { value: parsed, provider: attempt.provider, model: attempt.model };
    }

    if (failures.length === attempts.length) {
      console.error("[research.coach] provider failures:", failures.join(" | "));

      throw new Error(
        "Every available AI model failed to answer. They may all be rate limited right now — try again in a few minutes.",
      );
    }
  }

  if (lastRejection === "citation") {
    throw new FabricatedCitationError(citationExamples);
  }

  throw new Error(
    "The coach's answer could not be read, twice in a row. Your topic is still here — try again in a moment.",
  );
}

// Re-exported: the chain is where it is thrown, so a caller reaching for it
// here rather than in the domain module is not wrong.
export { FabricatedCitationError };
