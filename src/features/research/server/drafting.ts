import "server-only";

import { AiProvider, DraftAssistMode } from "@prisma/client";
import {
  completeStructured,
  getGroqProvider,
  getOpenRouterProvider,
  type OpenAiCompatibleProvider,
} from "@/src/lib/ai/providers/index";
import { geminiResearchModel, isGeminiConfigured } from "@/src/lib/ai/gemini/client";
import { generateGeminiResearchJson } from "@/src/lib/ai/gemini/research";
import { orderAttemptsByPreference } from "@/src/lib/ai/provider-order";
import {
  providerChainError,
  type ProviderFailure,
} from "@/src/lib/ai/provider-errors";
import type { PreferredProvider } from "@/src/features/settings/domain/defaults";
import {
  ADVICE_MOOD_RULES,
  ADVICE_MOOD_STRICT_PREFIX,
  type GuidancePoint,
} from "@/src/features/research/domain/advice-mood";
import {
  readGuidancePoint,
  type SectionBrief,
} from "@/src/features/research/domain/outline";
import {
  BareCitationError,
  logValidation,
  validateSectionProse,
  type SourcePack,
} from "@/src/features/research/server/citation-validation";
import {
  checkPackFits,
  packTooLargeChainError,
  packTooLargeError,
  renderPack,
  type PackTooLarge,
  type SectionPackResult,
} from "@/src/features/research/server/source-pack";
import { PublicError, toMessage } from "@/src/lib/errors";

// R5-4: generating for one section of a student's paper.
//
// This is the integrity core of the Research Workspace, so the rules here are
// carried by construction rather than by prompt wording — the lesson of #107,
// where a boundary that lived only in a prompt failed silently and only on
// some runs:
//
// - **One section, its own sources.** Every input carries a
//   `SectionPackResult` — the type only `assembleSectionPack` returns, and the
//   project pack does not satisfy — and exactly one section. There is no input
//   shape for a whole paper, so there is no whole-paper generation to gate.
// - **Citations close over that pack.** Every generated string passes through
//   `validateSectionProse` against the section pack (grounding-and-citations.md §8,
//   and §8a trap 1: every string, not the ones that look like prose).
// - **Coach output is chat.** `runSectionCoach` returns a `CoachTurn`; only
//   `runSectionProse` issues `GeneratedProse`, and `isGeneratedProse` accepts
//   nothing it did not issue. server/section-draft.ts, the one writer of
//   aiContent, refuses anything else — so Coach output cannot become section
//   content however a caller holds it.
// - **The student's text never reaches a prose prompt.** `ProseDraftInput` has
//   no field for it. Structure and Draft write from the sources; they are not
//   asked to rewrite the student's words into aiContent, which would blur the
//   two columns the R6 appendix depends on. Coach reads it, because coaching
//   their writing is the point, and Coach writes nothing.
// - **Coach is ADVICE**, so it is held to the #107 contract in
//   domain/advice-mood.ts, the same way methodology guidance is: retried once
//   on the stricter prompt, and a point that still decides is dropped.
//
// What is *not* here: the mode gate, metering and writing. Those are
// actions/draft.ts and server/section-draft.ts, and this module assumes it was
// only reached through them.

export type ProseMode = Extract<DraftAssistMode, "STRUCTURE" | "DRAFT">;

export type DraftSection = {
  title: string;
  slot: string;
  wordTarget: number | null;
  brief: SectionBrief | null;
};

/** What Structure and Draft are given. Deliberately no student text. */
export type ProseDraftInput = {
  section: DraftSection;
  /** From `assembleSectionPack`. The project pack does not type-check here. */
  sectionPack: SectionPackResult;
  researchQuestion: string | null;
  field: string | null;
  level: string;
  paperType: string;
};

/** What Coach is given: the same, plus what the student has written so far. */
export type CoachInput = ProseDraftInput & {
  studentText: string;
};

/** Prose for aiContent. Writable only because this module issued it. */
export type GeneratedProse = {
  readonly kind: "prose";
  readonly mode: ProseMode;
  /** Validated text. Citations are stable `[@sourceId]` markers, never `[Sn]`. */
  readonly text: string;
  /** The sources this generation was given, in the order they were numbered. */
  readonly packSourceIds: readonly string[];
  readonly provider: AiProvider;
  readonly model: string;
};

/** Coach guidance. Shown to the student as chat; never written to a section. */
export type CoachTurn = {
  readonly kind: "coach";
  readonly points: GuidancePoint[];
  readonly provider: AiProvider;
  readonly model: string;
};

// --- What may be written --------------------------------------------------

/**
 * Every `GeneratedProse` this module has handed out.
 *
 * A WeakSet rather than a brand field, because a field can be copied onto any
 * object and a membership cannot: a look-alike built by hand, a spread copy, or
 * a Coach turn cast to the type is not in here, so it is not writable.
 */
const issuedProse = new WeakSet<object>();

function issueProse(prose: Omit<GeneratedProse, "kind">): GeneratedProse {
  const issued: GeneratedProse = Object.freeze({
    kind: "prose" as const,
    mode: prose.mode,
    text: prose.text,
    packSourceIds: Object.freeze([...prose.packSourceIds]),
    provider: prose.provider,
    model: prose.model,
  });

  issuedProse.add(issued);

  return issued;
}

/** Whether `value` is prose this module issued — the only writable output. */
export function isGeneratedProse(value: unknown): value is GeneratedProse {
  return typeof value === "object" && value !== null && issuedProse.has(value);
}

// --- Output ceilings ------------------------------------------------------

/**
 * Per mode, because the three answers are different sizes. A Coach turn is a
 * handful of questions; a plan is a list; a draft is the section itself, and a
 * 3,000-word section needs most of 8,192 tokens. Sized generously against a
 * truncated JSON answer, which reads to the student as a failed run — the same
 * reasoning as `OUTLINE_MAX_OUTPUT_TOKENS`.
 */
const MAX_OUTPUT_TOKENS: Record<DraftAssistMode, number> = {
  COACH: 2_048,
  STRUCTURE: 4_096,
  DRAFT: 8_192,
};

// --- Prompts --------------------------------------------------------------

const CITATION_RULES = [
  "- Every source is numbered. Refer to a source ONLY as [S1], [S2] and so on, matching the numbers below.",
  '- NEVER write an author name, a year, a title, or a journal in a citation position. Write [S2], never "Reyes (2021)".',
  "- Only cite numbers that appear in the list. Do not invent a source, and do not refer to work you know of that is not listed.",
];

const CITATION_STRICT_PREFIX = [
  "IMPORTANT: a previous attempt was rejected because it cited a source by name instead of by number.",
  "Write [S1], [S2] and nothing else in every citation position. No authors. No years. No titles.",
];

/** Removes `[Sn]` from brief text: those numbers belong to the brief's pack. */
function withoutMarkers(text: string): string {
  return text.replace(/\[\s*S\d+\s*\]/gi, "").replace(/[ \t]{2,}/g, " ").trim();
}

function contextLines(input: ProseDraftInput): string[] {
  const { section } = input;
  const brief = section.brief;

  return [
    `Research question: ${input.researchQuestion ?? "(not yet saved)"}`,
    `Field: ${input.field ?? "(not given)"}. Level: ${input.level}. Paper type: ${input.paperType}.`,
    `The section: "${section.title}" (${section.slot})${
      section.wordTarget ? `, about ${section.wordTarget} words` : ""
    }.`,
    // The brief's own [Sn] numbers resolve against the pack it was generated
    // from, not this one, so they are stripped rather than passed on as
    // numbers that would point at the wrong paper.
    ...(brief
      ? [
          `What this section must accomplish: ${withoutMarkers(brief.purpose)}`,
          `What belongs elsewhere: ${withoutMarkers(brief.avoid)}`,
          ...(brief.argument
            ? [`The argument it has to land: ${withoutMarkers(brief.argument)}`]
            : []),
        ]
      : []),
  ];
}

function sourcesBlock(input: ProseDraftInput): string[] {
  const { packed } = input.sectionPack;

  return packed.length > 0
    ? [
        `The sources assigned to this section (${packed.length}) — the student's notes on each paper, not the papers themselves:`,
        renderPack(packed),
      ]
    : ["No sources are assigned to this section."];
}

export function buildProsePrompt(
  input: ProseDraftInput,
  mode: ProseMode,
  options: { strict: boolean },
): string {
  const task =
    mode === DraftAssistMode.DRAFT
      ? [
          "You are drafting one section of a student's paper, for them to revise. It will be shown to them marked as AI-written.",
          `Write the section as paragraphs of academic prose${
            input.section.wordTarget ? `, about ${input.section.wordTarget} words in total` : ""
          }.`,
          '- Return JSON: {"paragraphs": [{"text": "..."}]}.',
        ]
      : [
          "You are scaffolding one section of a student's paper. They will write it themselves from your plan, which is shown to them marked as a scaffold.",
          "Give one entry per paragraph: a topic sentence, and a short plan of what the paragraph covers.",
          '- Return JSON: {"paragraphs": [{"topicSentence": "...", "plan": ["...", "..."]}]}.',
        ];

  return [
    ...(options.strict ? CITATION_STRICT_PREFIX : []),
    ...task,
    ...contextLines(input),
    "Rules:",
    ...CITATION_RULES,
    "- Every statement about what the literature shows must cite the sources behind it.",
    "- Never invent data, results, participants, or numbers. Where the section needs the student's own methods or results, write a bracketed placeholder such as [your sample size here].",
    "- Write only this section. Do not write any other part of the paper.",
    ...sourcesBlock(input),
  ].join("\n");
}

export function buildCoachPrompt(
  input: CoachInput,
  options: { strict: boolean },
): string {
  const studentText = input.studentText.trim();

  return [
    ...(options.strict ? [...CITATION_STRICT_PREFIX, ...ADVICE_MOOD_STRICT_PREFIX] : []),
    "You are coaching a student who is writing one section of their own paper. You do not write any of it. You ask the questions that move their writing forward.",
    ...contextLines(input),
    studentText.length > 0
      ? `What the student has written for this section so far:\n"""\n${studentText}\n"""`
      : "The student has not written anything for this section yet.",
    "Give 3 to 5 points. Each is a decision or a gap the student has to resolve in their own text.",
    '- Return JSON: {"points": [{"decision": "...?", "considerations": ["..."], "justifyAgainst": "..."}]}.',
    "Rules:",
    ...ADVICE_MOOD_RULES,
    "- Never write a sentence the student could paste into their paper.",
    ...CITATION_RULES,
    ...sourcesBlock(input),
  ].join("\n");
}

/** One prose request's size, for the meter's hold — #101's sizing, per mode. */
export function proseRequestSize(input: ProseDraftInput, mode: ProseMode) {
  return {
    promptChars: buildProsePrompt(input, mode, { strict: true }).length,
    maxOutputTokens: MAX_OUTPUT_TOKENS[mode],
  };
}

/** One Coach request's size, for the meter's hold. */
export function coachRequestSize(input: CoachInput) {
  return {
    promptChars: buildCoachPrompt(input, { strict: true }).length,
    maxOutputTokens: MAX_OUTPUT_TOKENS.COACH,
  };
}

// --- Validation -----------------------------------------------------------

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * One generated string through the validator: rule 5, closure over the section
 * pack, and every selection rewritten to the stable `[@sourceId]` a section
 * stores (R5-5). A `[@…]` the model wrote itself is removed — it may only
 * select.
 */
function clean(value: unknown, pack: SourcePack, label: string): string {
  const result = validateSectionProse(typeof value === "string" ? value : "", pack);

  logValidation(`draft ${label}`, result);

  return result.value;
}

/** Validated prose, not yet issued: no provider, so not writable. */
export type ValidatedProse = {
  mode: ProseMode;
  text: string;
  packSourceIds: string[];
};

/**
 * A Structure or Draft answer, every string validated against the section pack.
 *
 * Throws `BareCitationError` the moment any string names a source — §8 rule 5
 * is all-or-nothing. Returns null for an answer with nothing usable in it.
 */
export function validateProseResponse(
  raw: unknown,
  mode: ProseMode,
  sectionPack: SectionPackResult,
): ValidatedProse | null {
  const record = asRecord(raw);

  if (!record || !Array.isArray(record.paragraphs)) {
    return null;
  }

  const { pack } = sectionPack;

  const paragraphs = record.paragraphs
    .map((entry, index) => {
      const paragraph = asRecord(entry);
      const label = `${mode.toLowerCase()}.paragraphs[${index}]`;

      if (mode === DraftAssistMode.DRAFT) {
        return clean(paragraph?.text, pack, label);
      }

      const topic = clean(paragraph?.topicSentence, pack, `${label}.topicSentence`);
      const plan = (Array.isArray(paragraph?.plan) ? paragraph.plan : [])
        .map((item) => clean(item, pack, `${label}.plan`))
        .filter((item) => item.length > 0);

      return [topic, ...plan.map((item) => `- ${item}`)]
        .filter((line) => line.length > 0)
        .join("\n");
    })
    .filter((paragraph) => paragraph.length > 0);

  if (paragraphs.length === 0) {
    return null;
  }

  return {
    mode,
    text: paragraphs.join("\n\n"),
    // What this generation was given, in the order it was numbered. The text
    // itself cites by stable id (R5-5), so this is the record of what the model
    // saw, not a key the text needs to be read.
    packSourceIds: sectionPack.packed.map((entry) => entry.id),
  };
}

/**
 * A Coach answer: every string validated against the section pack, then held
 * to the #107 contract by `readGuidancePoint` — the same two checks, in the
 * same order, as methodology guidance in server/outline.ts.
 *
 * A point that decides for the student is never returned. `rejected` counts
 * them, so the caller can retry once on the stricter prompt; on that retry the
 * caller passes `dropRejected` and what still decides is simply left out.
 */
export function validateCoachResponse(
  raw: unknown,
  sectionPack: SectionPackResult,
  options: { dropRejected: boolean },
): { points: GuidancePoint[]; rejected: number } | null {
  const record = asRecord(raw);

  if (!record || !Array.isArray(record.points)) {
    return null;
  }

  const { pack } = sectionPack;
  const points: GuidancePoint[] = [];
  let rejected = 0;

  record.points.forEach((entry, index) => {
    const rawPoint = asRecord(entry);
    const label = `coach.points[${index}]`;
    const cleaned = {
      decision: clean(rawPoint?.decision, pack, `${label}.decision`),
      considerations: (Array.isArray(rawPoint?.considerations)
        ? rawPoint.considerations
        : []
      ).map((item) => clean(item, pack, `${label}.considerations`)),
      justifyAgainst: clean(rawPoint?.justifyAgainst, pack, `${label}.justifyAgainst`),
    };

    const point = readGuidancePoint(cleaned, label, { requireDecision: true });

    if (point) {
      points.push(point);
      return;
    }

    const hadContent =
      cleaned.decision.length > 0 ||
      cleaned.justifyAgainst.length > 0 ||
      cleaned.considerations.some((item) => item.length > 0);

    if (hadContent) {
      rejected += 1;
    }
  });

  if (rejected > 0) {
    console.warn(
      `[research.draft] coach: ${rejected} point(s) decided for the student — ` +
        (options.dropRejected ? "dropped." : "retrying stricter."),
    );
  }

  return points.length > 0 || rejected > 0 ? { points, rejected } : null;
}

// --- Running --------------------------------------------------------------

const PROSE_SCHEMA = {
  DRAFT: {
    type: "object",
    properties: {
      paragraphs: {
        type: "array",
        items: {
          type: "object",
          properties: { text: { type: "string" } },
          required: ["text"],
        },
      },
    },
    required: ["paragraphs"],
  },
  STRUCTURE: {
    type: "object",
    properties: {
      paragraphs: {
        type: "array",
        items: {
          type: "object",
          properties: {
            topicSentence: { type: "string" },
            plan: { type: "array", items: { type: "string" } },
          },
          required: ["topicSentence", "plan"],
        },
      },
    },
    required: ["paragraphs"],
  },
} as const;

const COACH_SCHEMA = {
  type: "object",
  properties: {
    points: {
      type: "array",
      items: {
        type: "object",
        properties: {
          decision: { type: "string" },
          considerations: { type: "array", items: { type: "string" } },
          justifyAgainst: { type: "string" },
        },
        required: ["decision", "considerations", "justifyAgainst"],
      },
    },
  },
  required: ["points"],
} as const;

type Attempt = {
  provider: AiProvider;
  label: string;
  model: string;
  maxRequestTokens: number | null;
  run: (prompt: string) => Promise<unknown>;
};

/** The chain, Gemini included: asked-for work over cards, like a brief. */
function buildAttempts(
  schema: Record<string, unknown>,
  schemaName: string,
  maxOutputTokens: number,
): Attempt[] {
  const attempts: Attempt[] = [];

  if (isGeminiConfigured()) {
    attempts.push({
      provider: AiProvider.GEMINI,
      label: "Gemini",
      model: geminiResearchModel,
      maxRequestTokens: null,
      run: (prompt) =>
        generateGeminiResearchJson({
          prompt,
          schema,
          temperature: 0.4,
          maxOutputTokens,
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
      maxRequestTokens: provider.maxRequestTokens ?? null,
      run: (prompt) =>
        completeStructured(provider, [{ role: "user", content: prompt }], {
          schemaName,
          schema,
          temperature: 0.4,
          maxTokens: maxOutputTokens,
        }),
    });
  }

  return attempts;
}

type Judgement<T> = { accept: T } | { retry: string };

/**
 * The retry loop briefs and synthesis use: a bad answer is a prompt problem,
 * not a provider problem, so the same chain is asked once more firmly rather
 * than rotated. `judge` throws `BareCitationError` for rule 5, returns a retry
 * for anything else worth one more attempt, and may throw for a failure no
 * retry can fix.
 */
async function runWithRetry<T>(input: {
  prompt: (strict: boolean) => string;
  /** The same prompt with every card emptied — everything that is not a card. */
  overhead: (strict: boolean) => string;
  sourceCount: number;
  attempts: Attempt[];
  judge: (raw: unknown, strict: boolean) => Judgement<T>;
  subject: string;
  unreadable: string;
}): Promise<{ value: T; provider: AiProvider; model: string }> {
  if (input.attempts.length === 0) {
    throw new Error(
      "No AI provider is configured yet. Add GEMINI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY before drafting.",
    );
  }

  let bareCitation: BareCitationError | null = null;

  for (const strict of [false, true]) {
    const prompt = input.prompt(strict);
    const overheadChars = input.overhead(strict).length;
    const failures: ProviderFailure[] = [];
    let tooLarge: PackTooLarge | null = null;
    let sizeRefusals = 0;
    let retry = false;

    for (const attempt of input.attempts) {
      const fit = checkPackFits({
        promptChars: prompt.length,
        overheadChars,
        sourceCount: input.sourceCount,
        maxRequestTokens: attempt.maxRequestTokens,
      });

      if (fit) {
        tooLarge = fit;
        sizeRefusals += 1;
        failures.push({ label: attempt.label, error: packTooLargeError(attempt.label, fit) });
        continue;
      }

      let raw: unknown;

      try {
        raw = await attempt.run(prompt);
      } catch (error) {
        failures.push({ label: attempt.label, error });
        continue;
      }

      let judgement: Judgement<T>;

      try {
        judgement = input.judge(raw, strict);
      } catch (error) {
        if (error instanceof BareCitationError) {
          bareCitation = error;
          retry = true;
          break;
        }

        throw error;
      }

      if ("retry" in judgement) {
        console.warn(`[research.draft] ${attempt.label}: ${judgement.retry}`);
        retry = true;
        break;
      }

      return { value: judgement.accept, provider: attempt.provider, model: attempt.model };
    }

    if (!retry && failures.length === input.attempts.length) {
      console.error(
        "[research.draft] provider failures:",
        failures.map(({ label, error }) => `${label}: ${toMessage(error)}`).join(" | "),
      );

      if (tooLarge && sizeRefusals === input.attempts.length) {
        throw packTooLargeChainError(tooLarge, input.subject);
      }

      throw providerChainError(failures, input.subject);
    }
  }

  if (bareCitation) {
    throw bareCitation;
  }

  // A PublicError, so getErrorMessage shows the student this sentence rather
  // than a generic fallback: what failed, and that nothing was written.
  throw new PublicError(input.unreadable, "UNAVAILABLE");
}

function emptyCards(input: ProseDraftInput): ProseDraftInput {
  return {
    ...input,
    sectionPack: {
      ...input.sectionPack,
      packed: input.sectionPack.packed.map((source) => ({ ...source, text: "" })),
    },
  };
}

/**
 * Structure or Draft for one section. The only source of writable prose.
 *
 * Fails rather than returning something partial: two unreadable answers, or a
 * second answer that still names a source, is an honest failure with nothing
 * written — roadmap.md §8, error states.
 */
export async function runSectionProse(
  input: ProseDraftInput,
  mode: ProseMode,
  preferredProvider?: PreferredProvider,
): Promise<GeneratedProse> {
  const noun = mode === DraftAssistMode.DRAFT ? "draft" : "plan";
  const result = await runWithRetry<ValidatedProse>({
    prompt: (strict) => buildProsePrompt(input, mode, { strict }),
    overhead: (strict) => buildProsePrompt(emptyCards(input), mode, { strict }),
    sourceCount: input.sectionPack.packed.length,
    attempts: orderAttemptsByPreference(
      buildAttempts(PROSE_SCHEMA[mode], `research_section_${noun}`, MAX_OUTPUT_TOKENS[mode]),
      preferredProvider,
    ),
    judge: (raw) => {
      const validated = validateProseResponse(raw, mode, input.sectionPack);

      return validated
        ? { accept: validated }
        : { retry: `returned an unusable ${noun} — retrying with the stricter prompt.` };
    },
    subject: `write this section's ${noun}`,
    unreadable: `The ${noun} came back unreadable, twice in a row. Nothing was written to your section — try again in a moment.`,
  });

  return issueProse({
    mode: result.value.mode,
    text: result.value.text,
    packSourceIds: result.value.packSourceIds,
    provider: result.provider,
    model: result.model,
  });
}

/**
 * Coach for one section: questions, never prose. Returns a `CoachTurn`, which
 * nothing can write to a section.
 */
export async function runSectionCoach(
  input: CoachInput,
  preferredProvider?: PreferredProvider,
): Promise<CoachTurn> {
  const result = await runWithRetry<GuidancePoint[]>({
    prompt: (strict) => buildCoachPrompt(input, { strict }),
    overhead: (strict) =>
      buildCoachPrompt({ ...emptyCards(input), studentText: input.studentText }, { strict }),
    sourceCount: input.sectionPack.packed.length,
    attempts: orderAttemptsByPreference(
      buildAttempts(COACH_SCHEMA, "research_section_coach", MAX_OUTPUT_TOKENS.COACH),
      preferredProvider,
    ),
    judge: (raw, strict) => {
      const validated = validateCoachResponse(raw, input.sectionPack, {
        dropRejected: strict,
      });

      if (!validated) {
        return { retry: "returned unusable Coach guidance — retrying with the stricter prompt." };
      }

      // The #107 retry, on the first pass only. On the second, what still
      // decided has been dropped, so this cannot loop.
      if (!strict && validated.rejected > 0) {
        return { retry: "Coach guidance decided for the student — retrying stricter." };
      }

      if (validated.points.length === 0) {
        throw new PublicError(
          "Coach could only produce guidance that made decisions for you, so none of it was kept. Nothing was written — try again in a moment.",
          "UNAVAILABLE",
        );
      }

      return { accept: validated.points };
    },
    subject: "coach this section",
    unreadable:
      "Coach's answer came back unreadable, twice in a row. Nothing was written — try again in a moment.",
  });

  return Object.freeze({
    kind: "coach" as const,
    points: result.value,
    provider: result.provider,
    model: result.model,
  });
}
