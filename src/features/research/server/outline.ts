import "server-only";

import { createHash } from "node:crypto";
import { AiProvider, type Prisma, type ResearchTemplate } from "@prisma/client";
import { prisma } from "@/src/lib/db/client";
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
  METHODOLOGY_FIELD_KEYS,
  readGuidancePoint,
  type BriefScope,
  type GenericReason,
  type SectionBrief,
} from "@/src/features/research/domain/outline";
import {
  ADVICE_MOOD_RULES,
  ADVICE_MOOD_STRICT_PREFIX,
} from "@/src/features/research/domain/advice-mood";
import {
  getTemplateSlots,
  isMethodologySlot,
  sectionWordTarget,
} from "@/src/features/research/domain/templates";
import {
  BareCitationError,
  buildSourcePack,
  logValidation,
  validateClaims,
  validateProse,
  type SourcePack,
} from "@/src/features/research/server/citation-validation";
import {
  checkPackFits,
  packTooLargeChainError,
  packTooLargeError,
  renderPack,
  type PackedSource,
  type PackTooLarge,
} from "@/src/features/research/server/source-pack";
import { toMessage } from "@/src/lib/errors";
import { startingPartRows } from "@/src/features/research/server/sections";

// Creating the outline skeleton, and generating the briefs that hang off it.
//
// **Two operations with very different costs, deliberately kept apart.**
// Creating the skeleton is free: it is `createMany` over the project's template
// and spends nothing. Generating the briefs is one metered AI call. A student
// gets the shape of their paper without paying for it, and pays only when they
// want the briefs written — which also means a failed generation leaves a usable
// outline behind rather than nothing.
//
// ## Grounding: mixed, and separated by type rather than by instruction
//
// R4 is the first phase with mixed grounding (`grounding-and-citations.md` §3).
// Structural guidance is `ADVICE`; anything about what the literature says is
// `PROJECT`-grounded, carries `[Sn]`, and goes through the same validator.
//
// The separation is enforced by the shape of `SectionBrief`, not by asking the
// model nicely — see the long note at the top of `domain/outline.ts`. In this
// file that means:
//
// - `purpose` and `avoid` are **never read from the model's response**. They are
//   copied from `templates.ts` after the call returns. Even a model that
//   returned them is ignored.
// - `argument` goes through `validateProse`, so rule 5 applies.
// - `literaturePoints` goes through `validateClaims`, so an unanchored sentence
//   is demoted to an interpretation rather than stored as a finding.
// - methodology guidance goes through `validateProse` field by field. It is
//   `ADVICE` and should carry no citation at all, which is exactly why it is
//   checked — §3 calls `ADVICE` the level most likely to drift into confident
//   field-specific claims.
//
// Briefs are cached and read by R5's drafting, so the student's grounding
// preference is overridden to strict. §3 states that as a property of any
// generation whose output becomes grounding for other work, and names R4's
// briefs specifically. Like the other research generations, that is honoured by
// stating the rules inline rather than by calling `groundingRule()`.

// --- R4-4: the skeleton ----------------------------------------------------

/**
 * A skeleton row's id, derived from the project and the row's position rather
 * than random, so a double-submitted skeleton writes the *same* ids: the
 * second batch's chapters and parts are all skipped as duplicates, and its
 * parts never point at a chapter that was not inserted. Cuid-shaped.
 */
function skeletonId(projectId: string, order: number): string {
  return "c" + createHash("sha256").update("research-skeleton:" + projectId + ":" + order).digest("hex").slice(0, 24);
}

export type SkeletonResult = {
  /** How many rows this call actually inserted. Zero means it was already there. */
  created: number;
  /** Whether the project already had an outline before this ran. */
  alreadyPresent: boolean;
};

/**
 * Create the sections a template calls for.
 *
 * **`createMany` with `skipDuplicates`, and never a read-then-write.** The
 * transaction pooler makes `prisma.$transaction(async tx => …)` unsafe
 * (architecture.md §2), so idempotency under a double-submit comes from
 * `@@unique([projectId, order])` plus `skipDuplicates` instead of from a lock we
 * cannot take (data-model.md §7). A student who double-clicks Generate gets one
 * outline, not two interleaved ones.
 *
 * The count `createMany` returns is what tells the caller whether anything was
 * inserted, so "you already have an outline" is a fact read off the write rather
 * than a guess from a preceding count that could have been stale.
 *
 * **Chapters, each followed by its starting parts** (piece 2a): one flat,
 * contiguous order, chapters first in the batch so every part's parent exists
 * when it lands. Ids are derived (`skeletonId`), which is what keeps a
 * double-submit to one outline now that rows refer to each other. A project
 * that already has rows is left alone rather than topped up: positions are
 * fixed by the template, and filling gaps around a student's own outline
 * would interleave two shapes.
 */
export async function createSkeleton(
  userId: string,
  input: {
    projectId: string;
    template: ResearchTemplate;
    wordTarget: number;
    /** The Synthesis theme names, if any: the literature chapter gets a part per theme. */
    themeNames?: readonly string[];
  },
): Promise<SkeletonResult | null> {
  // Ownership of the parent, before writing children that point at it. A
  // `createMany` cannot be scoped by a `where`, so this check is its own query.
  const project = await prisma.researchProject.findFirst({
    where: { id: input.projectId, userId },
    select: { id: true, subQuestions: true, hypotheses: true },
  });

  if (!project) {
    return null;
  }

  const existing = await prisma.researchSection.count({
    where: { projectId: input.projectId, userId },
  });

  if (existing > 0) {
    return { created: 0, alreadyPresent: true };
  }

  const chapters: Prisma.ResearchSectionCreateManyInput[] = [];
  const parts: Prisma.ResearchSectionCreateManyInput[] = [];
  let order = 0;

  for (const slot of getTemplateSlots(input.template)) {
    const wordTarget = sectionWordTarget(slot.wordShare, input.wordTarget);
    const chapterId = skeletonId(input.projectId, order);
    chapters.push({
      id: chapterId,
      projectId: input.projectId,
      userId,
      slot: slot.slot,
      title: slot.title,
      order: order++,
      wordTarget,
    });

    for (const part of startingPartRows(input.template, { slot: slot.slot, wordTarget }, project, input.themeNames)) {
      parts.push({
        id: skeletonId(input.projectId, order),
        projectId: input.projectId,
        userId,
        parentId: chapterId,
        slot: part.slot,
        title: part.title,
        order: order++,
        wordTarget: part.wordTarget,
      });
    }
  }

  const [chapterResult, partResult] = await prisma.$transaction([
    prisma.researchSection.createMany({ data: chapters, skipDuplicates: true }),
    prisma.researchSection.createMany({ data: parts, skipDuplicates: true }),
  ]);
  const created = chapterResult.count + partResult.count;

  return {
    created,
    alreadyPresent: created < chapters.length + parts.length,
  };
}

// --- R4-5: brief generation ------------------------------------------------

/** One section the generator has to write a brief for. */
export type BriefTarget = {
  id: string;
  slot: string;
  title: string;
  order: number;
  purpose: string;
  avoid: string;
};

export type OutlineBriefInput = {
  sections: BriefTarget[];
  /** The numbered pack, or empty when there is no synthesis to draw on. */
  packed: PackedSource[];
  pack: SourcePack;
  researchQuestion: string | null;
  field: string | null;
  level: string;
  paperType: string;
  /** Themes and gaps, rendered compactly. Empty when synthesis is absent. */
  synthesisDigest: string;
  /**
   * Present when `packed` is one section's assigned sources rather than the
   * project pack (#108). Absent for a whole-outline run.
   *
   * Carries `hasSynthesis` because a section digest can be empty while a
   * synthesis exists (every claim also rests on a source outside the
   * section), and that must not read as "no synthesis". See `genericReason`.
   */
  sectionScope?: { hasSynthesis: boolean };
};

export type OutlineBriefRun = {
  /** Brief per section id. A section the model skipped is simply absent. */
  briefs: Map<string, SectionBrief>;
  provider: AiProvider;
  model: string;
  degradedGrounding: boolean;
  /** Nothing grounded was available, so the briefs are structural only. */
  generic: boolean;
};

/**
 * Whether this run has to degrade to a structural brief.
 *
 * **Keyed on the synthesis, not on the source cards**, and that is a decision
 * rather than an implementation detail. `roadmap.md` §7 says it twice: the R3
 * dependency is to "degrade to a generic brief and say so when synthesis is
 * absent", and the empty state is "generation is allowed, with a banner saying
 * briefs will be generic".
 *
 * The alternative — grounding briefs on the cached source cards directly when no
 * synthesis exists — was considered and rejected. It would work, and the
 * citation validator would apply identically, but it would mean doing R3's reduce
 * step inside R4's call:
 *
 * - **The student never reviews it.** Synthesis artifacts are shown, editable,
 *   and carry `editedAt`; briefs built from them inherit those corrections.
 *   Briefs built from raw cards would reduce eleven papers into per-section
 *   claims that nobody ever sees as claims, at outline quality, with no step at
 *   which a student could disagree.
 * - **It duplicates the map/reduce shape** `architecture.md` §3 exists to
 *   protect, producing a second, cheaper, invisible synthesis alongside the real
 *   one.
 * - **It needs a third provenance state.** `generic` is a boolean meaning "this
 *   brief does not draw on your literature". A brief grounded on cards but not on
 *   a synthesis is neither, and nothing records the difference.
 *
 * The remedy for the student is cheap and already signposted: synthesise, then
 * regenerate. The banner says exactly that.
 *
 * A digest that comes back empty although artifacts exist — every claim dropped
 * because its sources are not in this pack — also counts as generic, which is
 * correct: there is genuinely nothing grounded to build on.
 *
 * **A section-scoped run (#108) keys on two things instead.** No synthesis is
 * still generic, for every reason above. No assigned qualifying source is
 * generic too, and says so separately, because its remedy is assigning a
 * source rather than synthesising. But an empty *digest* is not: the section
 * digest drops any claim that also rests on a source outside the section, so
 * it can be empty while a synthesis exists and the section has its sources.
 * Treating that as generic would turn assigning sources into the way to lose
 * them. Those cards are cards the student has reviewed through the synthesis,
 * so the rejection above, which is about having no synthesis at all, does not
 * apply.
 */
function genericReason(input: OutlineBriefInput): GenericReason | null {
  if (input.sectionScope) {
    if (!input.sectionScope.hasSynthesis) {
      return "no-synthesis";
    }

    return input.packed.length === 0 ? "no-section-sources" : null;
  }

  return input.synthesisDigest.trim().length === 0 ? "no-synthesis" : null;
}

function isGenericRun(input: OutlineBriefInput): boolean {
  return genericReason(input) !== null;
}

const CITATION_RULES = [
  "- Every source is numbered. Refer to a source ONLY as [S1], [S2] and so on, matching the numbers below.",
  "- NEVER write an author name, a year, a title, or a journal in a citation position. Not once, not as an example, not in an explanation. Write [S3], never \"Reyes (2021)\".",
  "- Only cite numbers that appear in the list. Do not invent a source, and do not refer to work you know of that is not listed.",
  "- Every literature point must carry the numbers of the sources behind it in its sourceIds array, using the same [Sn] form.",
  "- If you cannot support a statement from the listed sources, leave sourceIds empty. It will be shown separately as your interpretation rather than as a finding.",
];

/**
 * The instruction that keeps the two grounding levels apart in the *output*.
 *
 * The type enforces it regardless, but a model told plainly which field is for
 * which produces a usable brief on the first attempt instead of a repaired one.
 */
const SEPARATION_RULES = [
  '- "argument" is about the STRUCTURE of the paper: what this section has to establish for the next one to follow. Do not put findings there.',
  '- "literaturePoints" is the ONLY place to say what the sources show. Every entry needs its [Sn] numbers.',
  "- Do not state anything about the student's field as fact unless a listed source supports it and you cite that source.",
];

const STRICTER_PREFIX = [
  "IMPORTANT: a previous attempt was rejected because it cited a source by name instead of by number.",
  "Write [S1], [S2] and nothing else in every citation position. No authors. No years. No titles.",
  // Both failures share one retry, because there is only one retry to share.
  // A response can be wrong in both ways at once and a second stricter pass
  // costs the same call either way; two separate retries would double the
  // price of a bad run to fix two halves of the same prompt problem.
  ...ADVICE_MOOD_STRICT_PREFIX,
];

export function buildOutlinePrompt(
  input: OutlineBriefInput,
  options: { strict: boolean },
): string {
  const hasSources = input.packed.length > 0;
  // A section run with a synthesis but nothing in its pack has no sources
  // because none are assigned, not because nothing was synthesised (#108).
  const unassignedSection =
    !hasSources && input.sectionScope?.hasSynthesis === true;

  return [
    ...(options.strict ? STRICTER_PREFIX : []),
    "You are helping a student turn their research into a writing plan. For each section of their paper, write a brief.",
    hasSources
      ? "You have their structured notes on the papers they have read — not the papers themselves. Work only from what is below."
      : unassignedSection
        ? "No sources are assigned to this section, so write the brief structurally and make no claim about what the literature says."
        : "They have not synthesised any sources yet, so write the briefs structurally and make no claim about what the literature says.",
    hasSources && input.sectionScope
      ? "The sources below are the ones the student assigned to this section. Draw only on them, even where the synthesis suggests other work exists."
      : null,
    "",
    "Rules:",
    ...(hasSources ? CITATION_RULES : []),
    ...SEPARATION_RULES,
    "",
    `The student is writing a ${input.paperType} at ${input.level} level.`,
    input.field ? `Their field: ${input.field}` : null,
    input.researchQuestion
      ? `Their research question: ${input.researchQuestion}`
      : "They have not settled on a research question yet.",
    "",
    input.synthesisDigest
      ? `What their synthesis found:\n${input.synthesisDigest}`
      : null,
    "",
    "Return JSON with a \"sections\" array. One entry per section below, each with:",
    '- "slot": the section\'s slot, copied exactly from the list.',
    '- "argument": one or two sentences on what this section must establish for the paper to hold together. Structural, not empirical.',
    hasSources
      ? '- "literaturePoints": 2-5 entries, each { "text", "sourceIds" }, saying what the collected sources contribute to THIS section. Omit or leave empty for a section the literature does not bear on, such as the methodology.'
      : unassignedSection
        ? '- "literaturePoints": an empty array. This section has no sources to draw on.'
        : '- "literaturePoints": an empty array. There is no synthesis to draw on.',
    '- "methodology": ONLY on the section whose slot is "methodology". An object with "design", "sampling", "instrument", "analysis" and "ethics". Each is an object with "decision" (a question the student answers, ending in "?"), "considerations" (2-4 short entries on what to weigh) and "justifyAgainst" (what their answer has to stand up to). Omit it entirely for every other section.',
    // From `domain/advice-mood.ts`, which also holds the check that enforces
    // them. One definition: a prompt asking for one thing while a check
    // enforces another is `grounding-and-citations.md` §8a trap 1 with two
    // files instead of one.
    ...ADVICE_MOOD_RULES,
    "",
    "The sections, in order:",
    input.sections
      .map(
        (section) =>
          `- slot: ${section.slot}\n  title: ${section.title}\n  what it must accomplish: ${section.purpose}\n  what belongs elsewhere: ${section.avoid}`,
      )
      .join("\n"),
    hasSources ? `\nThe ${input.packed.length} sources:` : null,
    hasSources ? renderPack(input.packed) : null,
  ]
    .filter((line): line is string => line !== null)
    .join("\n");
}

/**
 * One guidance point, as the model is asked for it — #107.
 *
 * **This is half of the fix, and the more durable half.** The old shape was
 * five strings, and a string can hold "Choose a sampling method" or "A
 * convenience sampling method will be employed" with nothing to tell them
 * apart. Three named slots, none of which is a place to put an answer, make
 * the violation awkward to express before any check runs.
 *
 * The check in `domain/advice-mood.ts` is the other half, because "awkward to
 * express" is not "impossible to express".
 */
const GUIDANCE_POINT_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    decision: { type: "string" },
    considerations: { type: "array", items: { type: "string" } },
    justifyAgainst: { type: "string" },
  },
  required: ["decision", "considerations", "justifyAgainst"],
  additionalProperties: false,
};

const OUTLINE_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    sections: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        properties: {
          slot: { type: "string" },
          argument: { type: "string" },
          literaturePoints: {
            type: "array",
            items: {
              type: "object",
              properties: {
                text: { type: "string" },
                sourceIds: { type: "array", items: { type: "string" } },
              },
              required: ["text", "sourceIds"],
              additionalProperties: false,
            },
          },
          methodology: {
            type: "object",
            properties: Object.fromEntries(
              METHODOLOGY_FIELD_KEYS.map((key) => [key, GUIDANCE_POINT_SCHEMA]),
            ),
            required: [...METHODOLOGY_FIELD_KEYS],
            additionalProperties: false,
          },
        },
        required: ["slot", "argument", "literaturePoints"],
        additionalProperties: false,
      },
    },
  },
  required: ["sections"],
  additionalProperties: false,
};

/**
 * Room for the answer.
 *
 * Five to seven briefs, each with an argument, several anchored literature
 * points, and one of them carrying five fields of methodology guidance, runs
 * past the 4,096-token default — and a response cut off mid-object is
 * unreadable JSON, which reads to the student as a failed run. The same
 * reasoning, and the same number, as the synthesis call next door.
 */
const OUTLINE_MAX_OUTPUT_TOKENS = 8_192;

/**
 * The input a run actually sends.
 *
 * When there is no synthesis, the pack is not sent at all. That is what makes
 * "generic" true rather than merely labelled: with no sources in the prompt
 * there are no `[Sn]` to cite, the citation rules are omitted, and
 * `literaturePoints` is explicitly asked for as an empty array. Enforced here
 * rather than trusted to the caller, so the contradictory combination — a pack
 * in the prompt and a generic flag on the result — cannot be constructed.
 */
function effectiveInput(input: OutlineBriefInput): OutlineBriefInput {
  return isGenericRun(input)
    ? { ...input, packed: [], pack: buildSourcePack([]), synthesisDigest: "" }
    : input;
}

/**
 * What one brief request sends and may receive, for the meter's hold (#101).
 *
 * Built from `effectiveInput`, so a generic run is not held for a pack it will
 * not send. The stricter prompt, because it is the longer of the two a run can
 * send; one request rather than two, because the meter charges the retry when
 * it happens and a hold at twice the price would refuse students on the
 * strength of one that usually does not.
 *
 * A single-section run is sized from its own input, which since #108 carries
 * only that section's assigned sources and the claims they wholly support.
 * Before #108 it sent the whole pack, ~98% of a full run's prompt.
 */
export function outlineRequestSize(input: OutlineBriefInput) {
  return {
    promptChars: buildOutlinePrompt(effectiveInput(input), { strict: true })
      .length,
    maxOutputTokens: OUTLINE_MAX_OUTPUT_TOKENS,
  };
}

type Attempt = {
  provider: AiProvider;
  label: string;
  model: string;
  /**
   * This provider's per-request token ceiling, or null when it has none.
   *
   * Carried on the attempt so the loop can refuse an over-budget prompt before
   * sending it, rather than learning the ceiling from a rejection (#105).
   */
  maxRequestTokens: number | null;
  run: (prompt: string) => Promise<unknown>;
};

/**
 * The chain, Gemini included.
 *
 * Like a synthesis and unlike a source card, this reads cards rather than a PDF,
 * so no request here is PDF-capable and the reason cards avoid Gemini does not
 * apply. This is asked-for work, so honouring the student's preferred provider
 * is the ordinary case of architecture.md §3 property 4.
 */
function buildAttempts(): Attempt[] {
  const attempts: Attempt[] = [];

  if (isGeminiConfigured()) {
    attempts.push({
      provider: AiProvider.GEMINI,
      label: "Gemini",
      model: geminiResearchModel,
      // No per-request ceiling worth enforcing: Gemini's context dwarfs any pack
      // this feature can assemble. Its scarcity is requests per day.
      maxRequestTokens: null,
      run: (prompt) =>
        generateGeminiResearchJson({
          prompt,
          schema: OUTLINE_SCHEMA,
          temperature: 0.3,
          maxOutputTokens: OUTLINE_MAX_OUTPUT_TOKENS,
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
          schemaName: "research_outline_briefs",
          schema: OUTLINE_SCHEMA,
          temperature: 0.3,
          maxTokens: OUTLINE_MAX_OUTPUT_TOKENS,
        }),
    });
  }

  return attempts;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || Array.isArray(value) || typeof value !== "object") {
    return null;
  }

  return value as Record<string, unknown>;
}

/** One guidance string through the citation validator, logged like the rest. */
function cleanProse(value: unknown, pack: SourcePack, label: string): string {
  const result = validateProse(typeof value === "string" ? value : "", pack);

  logValidation(`outline brief ${label}`, result);

  return result.value;
}

/**
 * Everything the model returned, put through the validator before any of it is
 * believed.
 *
 * Throws `BareCitationError` the moment an author-year appears anywhere —
 * including inside methodology guidance, which is `ADVICE` and has even less
 * business naming a source than a literature point does. §8 rule 5 is
 * deliberately all-or-nothing: a response that invented one citation has no
 * claim on being trusted for the rest.
 *
 * Returns null for a shape with nothing usable in it, which the caller treats as
 * a retryable failure.
 *
 * **Methodology guidance additionally goes through the mood check** (#107,
 * `domain/advice-mood.ts`). A point that decides the student's methodology for
 * them is never stored. On the first attempt the rejected slots are reported
 * and the caller retries with the stricter preamble; on the second the caller
 * passes `dropRejectedGuidance` and the point is dropped while the rest of the
 * brief stands. Dropping is the whole point of the design: `testing.md` §6b
 * settles the failure direction, and it is the same one `supportingRows()` had
 * to get right.
 *
 * **`purpose` and `avoid` are taken from `targets`, never from `raw`.** That is
 * the structural half of the mixed-grounding rule, and reading it from the model
 * would be the one place a field-specific claim could enter a brief without
 * passing a citation check.
 */
export type BriefValidation = {
  briefs: Map<string, SectionBrief>;
  /**
   * Slots whose methodology guidance failed the mood check.
   *
   * Reported rather than thrown: unlike a bare citation, guidance in the wrong
   * mood does not discredit the rest of the response. The argument and the
   * literature points went through their own validators and are as trustworthy
   * as they ever were.
   */
  guidanceRejectedSlots: string[];
};

export function validateBriefs(
  raw: unknown,
  targets: BriefTarget[],
  pack: SourcePack,
  options: {
    generic: boolean;
    /** Defaults to "no-synthesis" for a generic run, the pre-#108 meaning. */
    genericReason?: GenericReason | null;
    /** Defaults to "project", the pre-#108 meaning. */
    scope?: BriefScope;
    packSourceIds: string[];
    /** Second attempt: drop rejected guidance instead of asking for a retry. */
    dropRejectedGuidance: boolean;
  },
): BriefValidation | null {
  const record = asRecord(raw);
  const entries = Array.isArray(record?.sections) ? record.sections : [];

  if (entries.length === 0) {
    return null;
  }

  const bySlot = new Map(targets.map((target) => [target.slot, target]));
  const briefs = new Map<string, SectionBrief>();
  const guidanceRejectedSlots: string[] = [];

  for (const entry of entries) {
    const item = asRecord(entry);
    const slot = typeof item?.slot === "string" ? item.slot.trim() : "";
    const target = bySlot.get(slot);

    // A slot the model invented has no section to attach to. Dropped rather
    // than guessed at by position: a response one entry short would otherwise
    // shift every brief onto the wrong section, which is worse than a missing
    // brief because it looks correct.
    if (!target) {
      continue;
    }

    const argument = validateProse(
      typeof item?.argument === "string" ? item.argument : "",
      pack,
    );

    const rawPoints = Array.isArray(item?.literaturePoints)
      ? item.literaturePoints
      : [];
    const literaturePoints = validateClaims(
      rawPoints
        .map((point) => asRecord(point))
        .filter((point): point is Record<string, unknown> => point !== null)
        .map((point) => ({
          text: typeof point.text === "string" ? point.text : "",
          sourceIds: Array.isArray(point.sourceIds) ? point.sourceIds : [],
        }))
        .filter((point) => point.text.trim().length > 0),
      pack,
    );

    logValidation(`outline brief (${slot}) argument`, argument);
    logValidation(`outline brief (${slot}) literature points`, literaturePoints);

    // Guidance only on the methodology section, whatever the model returned.
    // A model that attached methodology guidance to the introduction is not
    // asked twice; the field is simply not read there.
    const methodologyRaw = isMethodologySlot(target.slot)
      ? asRecord(item?.methodology)
      : null;

    let methodology: SectionBrief["methodology"] = null;

    if (methodologyRaw) {
      // Two checks, in this order, and they answer different questions.
      // `validateProse` asks "does this cite anything it may not" — rule 5
      // applies to ADVICE as much as anywhere, and §3 calls ADVICE the level
      // most likely to drift into confident field-specific claims.
      // `readGuidancePoint` asks "is this advice at all, or is it a decision" —
      // the #107 boundary, which no citation check can see.
      const fields = METHODOLOGY_FIELD_KEYS.map((key) => {
        const sent = methodologyRaw[key];
        const rawPoint = asRecord(sent);

        // A model that answered with the pre-#107 flat string is read as one
        // rather than skipped. Skipping would drop the content — harmless —
        // but would also carry it past `validateProse`, and §8 rule 5 is
        // all-or-nothing: a response that named a source must be refused
        // outright, not quietly relieved of the field that named it while its
        // argument and literature points are kept.
        const considerationsRaw: unknown[] = rawPoint
          ? Array.isArray(rawPoint.considerations)
            ? rawPoint.considerations
            : []
          : typeof sent === "string"
            ? [sent]
            : [];

        const cleaned = {
          decision: cleanProse(rawPoint?.decision, pack, `methodology.${key}.decision`),
          considerations: considerationsRaw.map((entry) =>
            cleanProse(entry, pack, `methodology.${key}.considerations`),
          ),
          justifyAgainst: cleanProse(
            rawPoint?.justifyAgainst,
            pack,
            `methodology.${key}.justifyAgainst`,
          ),
        };

        // `requireDecision` because this is a response, not a stored row: the
        // question is the enforced half of the contract, and a point that
        // skipped it is refused here rather than rendered as an empty panel.
        // The safe reader keeps the other default, for rows written before the
        // contract existed.
        const point = readGuidancePoint(cleaned, key, { requireDecision: true });

        // Null means one of two very different things, and only one of them
        // is worth a second metered call: the field was **empty**, which is a
        // legitimate answer, or it was **refused**, which is #107.
        const hadContent =
          cleaned.decision.length > 0 ||
          cleaned.justifyAgainst.length > 0 ||
          cleaned.considerations.some((entry) => entry.trim().length > 0);

        return [key, point, point === null && hadContent] as const;
      });

      const rejected = fields.filter(([, , wasRefused]) => wasRefused);

      if (rejected.length > 0) {
        guidanceRejectedSlots.push(target.slot);
        console.warn(
          `[research.outline] ${target.slot}: guidance decided for the student in ` +
            `${rejected.map(([key]) => key).join(", ")} — ` +
            (options.dropRejectedGuidance ? "dropped." : "retrying stricter."),
        );
      }

      const guidance = Object.fromEntries(
        fields.map(([key, point]) => [key, point]),
      ) as NonNullable<SectionBrief["methodology"]>;

      methodology = Object.values(guidance).some((value) => value !== null)
        ? guidance
        : null;
    }

    briefs.set(target.id, {
      // Structural half: from the template, not the model.
      purpose: target.purpose,
      avoid: target.avoid,
      argument: argument.value,
      literaturePoints: literaturePoints.value,
      methodology,
      generic: options.generic,
      genericReason: options.generic
        ? (options.genericReason ?? "no-synthesis")
        : null,
      scope: options.scope ?? "project",
      // What a marker in `argument` resolves against when this is rendered,
      // long after the run. See the field's own note in domain/outline.ts.
      packSourceIds: options.packSourceIds,
    });
  }

  return briefs.size > 0 ? { briefs, guidanceRejectedSlots } : null;
}

/**
 * One outline-brief run: **one AI call for every section**, not one per section.
 *
 * Roadmap §7 is explicit that this is one call covering all briefs. Splitting it
 * would multiply the cost by the section count for no gain — the model needs the
 * same pack and the same question in context for all of them, and a brief for
 * the discussion is only coherent while the introduction's is in view.
 * Regenerating a *single* brief is a separate call (`runSingleBrief`) on that
 * section's assigned sources only (#108), so its size follows the assignment.
 *
 * The retry loop is the synthesis one, for the same reason: a response that
 * cited by name or came back unreadable is a prompt problem rather than a
 * provider problem, so the same chain is asked more firmly rather than rotated.
 */
export async function runOutlineBriefs(
  input: OutlineBriefInput,
  preferredProvider?: PreferredProvider,
  degradedGrounding = false,
): Promise<OutlineBriefRun> {
  const attempts = orderAttemptsByPreference(buildAttempts(), preferredProvider);

  if (attempts.length === 0) {
    throw new Error(
      "No AI provider is configured yet. Add GEMINI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY before generating briefs.",
    );
  }

  // Keyed on the synthesis, not on the pack; and for a section, on its
  // assignment too. See `genericReason`.
  const reason = genericReason(input);
  const generic = reason !== null;
  const scope: BriefScope = input.sectionScope ? "section" : "project";
  const effective = effectiveInput(input);

  let sawBareCitation = false;
  let citationExamples: string[] = [];

  for (const strict of [false, true]) {
    const prompt = buildOutlinePrompt(effective, { strict });
    // Everything in the prompt that is not card *text*: the rules, the section
    // list with its purpose/avoid prose, the digest, the schema description, the
    // "N sources" header and the `[Sn]` delimiters.
    //
    // Measured with the cards **present but empty**, not with an empty pack. An
    // empty pack flips `hasSources` false, which drops the citation rules and
    // swaps the literaturePoints instruction — so it measures a different prompt
    // and understates the real overhead. That produced a fitting count one
    // source too high, which is worse than no count at all: it sends a student
    // to a number that still does not fit.
    const overheadChars = buildOutlinePrompt(
      {
        ...effective,
        packed: effective.packed.map((source) => ({ ...source, text: "" })),
      },
      { strict },
    ).length;
    const failures: ProviderFailure[] = [];
    let tooLarge: PackTooLarge | null = null;
    let sizeRefusals = 0;

    for (const attempt of attempts) {
      // Before the request, not after its rejection (#105). A pack cannot be
      // trimmed the way a paper can, so this is a refusal rather than a resize.
      const fit = checkPackFits({
        promptChars: prompt.length,
        overheadChars,
        sourceCount: effective.packed.length,
        maxRequestTokens: attempt.maxRequestTokens,
      });

      if (fit) {
        tooLarge = fit;
        sizeRefusals += 1;
        failures.push({
          label: attempt.label,
          error: packTooLargeError(attempt.label, fit),
        });
        continue;
      }

      let raw: unknown;

      try {
        raw = await attempt.run(prompt);
      } catch (error) {
        failures.push({ label: attempt.label, error });
        continue;
      }

      let validated: BriefValidation | null;

      try {
        // Validated against the pack that was actually **sent**, which on a
        // generic run is empty — so a model that invented an `[Sn]` anyway has it
        // dropped rather than resolved against sources it never saw.
        validated = validateBriefs(raw, effective.sections, effective.pack, {
          generic,
          genericReason: reason,
          scope,
          // The pack in the order it was numbered, so `[S3]` in a stored brief
          // still means the third source that was sent.
          packSourceIds: effective.packed.map((entry) => entry.id),
          // On the second pass there is nothing left to retry with, so a point
          // that still decides for the student is dropped (#107).
          dropRejectedGuidance: strict,
        });
      } catch (error) {
        if (error instanceof BareCitationError) {
          sawBareCitation = true;
          citationExamples = error.examples;
          break;
        }

        throw error;
      }

      if (!validated) {
        console.warn(
          `[research.outline] ${attempt.label} returned an unusable shape — retrying with the stricter prompt.`,
        );
        break;
      }

      // The #107 retry. Only on the first pass: on the second, `validateBriefs`
      // was told to drop instead, so there is nothing left to reject and this
      // cannot loop.
      if (!strict && validated.guidanceRejectedSlots.length > 0) {
        break;
      }

      return {
        briefs: validated.briefs,
        provider: attempt.provider,
        model: attempt.model,
        degradedGrounding,
        generic,
      };
    }

    if (failures.length === attempts.length) {
      console.error(
        "[research.outline] provider failures:",
        failures
          .map(({ label, error }) => `${label}: ${toMessage(error)}`)
          .join(" | "),
      );

      // Every provider refused on size, so the actionable sentence is the source
      // count rather than the chain's "try again in a moment" — waiting cannot
      // make a prompt smaller. Only this layer knows what a source is, which is
      // why the message is built here and not in provider-errors.ts.
      //
      // `sizeRefusals === attempts.length` rather than merely "some refusal was
      // a size one": if Gemini was rate-limited and only Groq refused on size,
      // the chain's message is the more honest one, because a retry genuinely
      // might succeed on Gemini.
      if (tooLarge && sizeRefusals === attempts.length) {
        throw packTooLargeChainError(tooLarge, "write section briefs for");
      }

      throw providerChainError(failures, "write these section briefs");
    }
  }

  if (sawBareCitation) {
    throw new BareCitationError(citationExamples);
  }

  throw new Error(
    "The briefs came back unreadable, twice in a row. Nothing was saved and your outline is untouched — try again in a moment.",
  );
}

/**
 * Regenerate one section's brief.
 *
 * Grounded on that section's assigned sources (#108): the caller passes a
 * section pack and `sectionScope`. It is the same call with one section in
 * `sections`, which is why there is no second prompt builder and no second
 * schema: a divergence between the two would show up as one brief that reads
 * differently from its neighbours, which is the kind of bug nobody files.
 */
export async function runSingleBrief(
  input: OutlineBriefInput,
  preferredProvider?: PreferredProvider,
  degradedGrounding = false,
): Promise<OutlineBriefRun> {
  if (input.sections.length !== 1) {
    throw new Error(
      "runSingleBrief regenerates exactly one section. Use runOutlineBriefs for the whole outline.",
    );
  }

  return runOutlineBriefs(input, preferredProvider, degradedGrounding);
}
