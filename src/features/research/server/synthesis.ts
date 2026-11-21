import "server-only";

import { AiProvider } from "@prisma/client";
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
import { OUTPUT_FILL } from "@/src/features/usage/domain/limits";
import type {
  Contradictions,
  GapAnalysis,
  ThemeMap,
} from "@/src/features/research/domain/synthesis";
import {
  BareCitationError,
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

// The reduce step: one call over the cached cards, producing themes,
// contradictions and a gap analysis together.
//
// **One call, not three.** Splitting them would triple the cost for no gain —
// the model needs the same pack in context for all three, and the
// contradictions are only findable while the themes are in view. They come
// back as one structured response and are written as three artifacts.
//
// Grounding is `PROJECT` level forced to `strict`, whatever the student's
// preference. This is the cached-artifact case in
// `grounding-and-citations.md` §3: a synthesis is read by the outline and the
// draft rather than by a person checking it, so an "open" preference that is
// reasonable for a study chat would contaminate everything built on top.
//
// And §1, which is the rule the whole phase turns on: **the model may never
// emit a citation, only select one.** It is handed a numbered pack and asked
// for `[Sn]`. Everything it returns goes through `citation-validation.ts`
// before anything is stored, because a prompt instruction is necessary and
// insufficient.

export type SynthesisInput = {
  packed: PackedSource[];
  pack: SourcePack;
  researchQuestion: string | null;
  field: string | null;
};

export type SynthesisRun = {
  themeMap: ThemeMap;
  contradictions: Contradictions;
  gapAnalysis: GapAnalysis;
  provider: AiProvider;
  model: string;
  /** Cards were built from extracted text, so the synthesis inherits that. */
  degradedGrounding: boolean;
};

const CITATION_RULES = [
  "- Every source is numbered. Refer to a source ONLY as [S1], [S2] and so on, matching the numbers below.",
  "- NEVER write an author name, a year, a title, or a journal in a citation position. Not once, not as an example, not in an explanation. Write [S3], never \"Reyes (2021)\".",
  "- Only cite numbers that appear in the list. Do not invent a source, and do not refer to work you know of that is not listed.",
  "- Every claim must carry the numbers of the sources that support it in its sourceIds array, using the same [Sn] form.",
  "- If you cannot support a statement from the listed sources, you may still make it — leave sourceIds empty and it will be shown separately as your interpretation rather than as a finding.",
];

const STRICTER_PREFIX = [
  "IMPORTANT: a previous attempt was rejected because it cited a source by name instead of by number.",
  "Write [S1], [S2] and nothing else in every citation position. No authors. No years. No titles.",
];

export function buildSynthesisPrompt(
  input: SynthesisInput,
  options: { strict: boolean },
): string {
  return [
    ...(options.strict ? STRICTER_PREFIX : []),
    "You are analysing a set of papers a student has read, to help them write a literature review.",
    "You have their structured notes on each paper — not the papers themselves. Work only from what is below.",
    "",
    "Rules:",
    ...CITATION_RULES,
    "- Base every finding on what the notes actually say. Do not add what you know about the field from elsewhere.",
    "",
    input.field ? `The student's field: ${input.field}` : null,
    input.researchQuestion
      ? `Their research question: ${input.researchQuestion}`
      : "They have not settled on a research question yet.",
    "",
    "Return JSON with exactly these keys:",
    '- "themes": 3-6 named themes across the sources. Each has "name" and "claims"; each claim has "text" and "sourceIds".',
    '- "unthemedSourceIds": the [Sn] numbers of sources that fit under no theme. Empty array if none. A source that fits nowhere is worth saying out loud.',
    '- "contradictions": where sources disagree. Each has "summary", "claims" (one per side), and "explanation" — a candidate reason for the conflict, such as different populations, eras, or measures.',
    '- "gapAnalysis": an object with "gaps" (claims describing what the collected literature does not cover), "justification" (one paragraph justifying a study in that gap), and "matchesResearchQuestion" (boolean) with "mismatchExplanation" when it is false.',
    input.researchQuestion
      ? '- For "matchesResearchQuestion": say whether the gap you found is actually what their research question asks about. If it is not, say so plainly — a student aiming at the wrong gap needs to hear it now.'
      : '- Set "matchesResearchQuestion" to true and leave "mismatchExplanation" empty: there is no question to check against.',
    "",
    `The ${input.packed.length} sources:`,
    renderPack(input.packed),
  ]
    .filter((line): line is string => line !== null)
    .join("\n");
}

const SYNTHESIS_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    themes: {
      type: "array",
      minItems: 1,
      maxItems: 6,
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          claims: {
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
        },
        required: ["name", "claims"],
        additionalProperties: false,
      },
    },
    unthemedSourceIds: { type: "array", items: { type: "string" } },
    contradictions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          summary: { type: "string" },
          claims: {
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
          explanation: { type: "string" },
        },
        required: ["summary", "claims", "explanation"],
        additionalProperties: false,
      },
    },
    gapAnalysis: {
      type: "object",
      properties: {
        gaps: {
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
        justification: { type: "string" },
        matchesResearchQuestion: { type: "boolean" },
        mismatchExplanation: { type: "string" },
      },
      required: [
        "gaps",
        "justification",
        "matchesResearchQuestion",
        "mismatchExplanation",
      ],
      additionalProperties: false,
    },
  },
  required: ["themes", "unthemedSourceIds", "contradictions", "gapAnalysis"],
  additionalProperties: false,
};

/**
 * Room for the answer on the OpenAI-compatible providers.
 *
 * Themes, contradictions and a gap analysis over eleven sources, each claim
 * carrying its markers, run past the 4,096-token default once a reasoning
 * model's scratchpad is counted — and a response cut off mid-object is
 * unreadable JSON, which reads to the student as a failed run. Groq does not
 * count `max_tokens` against its per-request limit (checked directly), so the
 * headroom costs nothing until it is used.
 */
const SYNTHESIS_MAX_OUTPUT_TOKENS = 8_192;

/**
 * What one synthesis request sends and may receive, for the meter's hold (#101).
 *
 * The stricter prompt, because it is the longer of the two a run can send.
 * The hold sizes one request, not the retry: the meter charges what the run
 * actually cost either way, and a hold at twice the price would refuse
 * students on the strength of a retry that usually does not fire.
 */
export function synthesisRequestSize(input: SynthesisInput) {
  // Two measured 12-card runs used 1,970 and 2,210 output tokens (#126).
  // Hold for 3,000 even on smaller packs: all runs produce the same three
  // artifacts. Scale up for more cards until we reach the original estimate.
  const estimatedOutputTokens = Math.min(
    Math.ceil(SYNTHESIS_MAX_OUTPUT_TOKENS * OUTPUT_FILL),
    250 * Math.max(12, input.packed.length),
  );

  return {
    promptChars: buildSynthesisPrompt(input, { strict: true }).length,
    maxOutputTokens: SYNTHESIS_MAX_OUTPUT_TOKENS,
    estimatedOutputTokens,
  };
}

type Attempt = {
  provider: AiProvider;
  label: string;
  model: string;
  /**
   * This provider's per-request token ceiling, or null when it has none.
   *
   * Carried on the attempt so the loop can refuse an over-budget pack before
   * sending it, rather than learning the ceiling from a rejection (#105).
   */
  maxRequestTokens: number | null;
  run: (prompt: string) => Promise<unknown>;
};

/**
 * The chain, Gemini included.
 *
 * Unlike a source card, a synthesis reads no PDF — it reads cards — so no
 * request here is PDF-capable and the reason cards avoid Gemini does not
 * apply. This is asked-for work at the top of the phase's value, and honouring
 * a student's preferred provider for it is the ordinary case of
 * architecture.md §3 property 4.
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
          schema: SYNTHESIS_SCHEMA,
          temperature: 0.3,
          maxOutputTokens: SYNTHESIS_MAX_OUTPUT_TOKENS,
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
          schemaName: "research_synthesis",
          schema: SYNTHESIS_SCHEMA,
          temperature: 0.3,
          maxTokens: SYNTHESIS_MAX_OUTPUT_TOKENS,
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

/**
 * Everything the model returned, put through the validator before any of it is
 * believed.
 *
 * Throws `BareCitationError` — from `validateProse` — the moment an author-year
 * appears anywhere, including inside a contradiction's explanation. §8 rule 5
 * is deliberately all-or-nothing: a response that invented one citation has no
 * claim on being trusted for the rest.
 */
function validateResponse(raw: unknown, pack: SourcePack): Omit<
  SynthesisRun,
  "provider" | "model" | "degradedGrounding"
> | null {
  const record = asRecord(raw);

  if (!record) {
    return null;
  }

  const rawThemes = Array.isArray(record.themes) ? record.themes : [];

  if (rawThemes.length === 0) {
    return null;
  }

  const dropped: string[] = [];
  const outOfScope: string[] = [];
  let demoted = 0;

  function track(result: {
    droppedMarkers: string[];
    outOfScopeIds: string[];
    demotedClaims: number;
  }) {
    dropped.push(...result.droppedMarkers);
    outOfScope.push(...result.outOfScopeIds);
    demoted += result.demotedClaims;
  }

  const themes = rawThemes
    .map((entry) => {
      const theme = asRecord(entry);

      // Through the validator like everything else. A theme name is generated
      // prose too, and one that read "Reyes (2021) and the attention debate"
      // used to sail past rule 5 untouched — the check was on the claims
      // underneath it, not on the heading a student reads first.
      const name = validateProse(
        typeof theme?.name === "string" ? theme.name : "",
        pack,
      );

      if (!name.value) {
        return null;
      }

      const claims = validateClaims(
        Array.isArray(theme?.claims) ? (theme.claims as never) : [],
        pack,
      );

      track(name);
      track(claims);

      return { name: name.value, claims: claims.value };
    })
    .filter((theme): theme is ThemeMap["themes"][number] => theme !== null);

  if (themes.length === 0) {
    return null;
  }

  const contradictions = (
    Array.isArray(record.contradictions) ? record.contradictions : []
  )
    .map((entry) => {
      const item = asRecord(entry);
      const summary = validateProse(
        typeof item?.summary === "string" ? item.summary : "",
        pack,
      );

      if (!summary.value) {
        return null;
      }

      const claims = validateClaims(
        Array.isArray(item?.claims) ? (item.claims as never) : [],
        pack,
      );
      const explanation = validateProse(
        typeof item?.explanation === "string" ? item.explanation : "",
        pack,
      );

      track(summary);
      track(claims);
      track(explanation);

      return {
        summary: summary.value,
        claims: claims.value,
        explanation: explanation.value,
      };
    })
    .filter(
      (entry): entry is Contradictions["contradictions"][number] => entry !== null,
    );

  const rawGaps = asRecord(record.gapAnalysis);
  const gaps = validateClaims(
    Array.isArray(rawGaps?.gaps) ? (rawGaps.gaps as never) : [],
    pack,
  );
  const justification = validateProse(
    typeof rawGaps?.justification === "string" ? rawGaps.justification : "",
    pack,
  );
  const mismatch = validateProse(
    typeof rawGaps?.mismatchExplanation === "string"
      ? rawGaps.mismatchExplanation
      : "",
    pack,
  );

  track(gaps);
  track(justification);
  track(mismatch);

  // §8 rule 6: a rising rate here is the signal a prompt or a provider has
  // regressed, so it is logged even when the response was repaired cleanly.
  logValidation("synthesis", {
    droppedMarkers: dropped,
    outOfScopeIds: outOfScope,
    demotedClaims: demoted,
  });

  const unthemed = (
    Array.isArray(record.unthemedSourceIds) ? record.unthemedSourceIds : []
  )
    .map((raw) => {
      const match = /^\[?\s*S?(\d+)\s*\]?$/i.exec(String(raw).trim());

      return match ? pack.byIndex.get(Number(match[1])) : undefined;
    })
    .filter(
      (id): id is string => typeof id === "string" && pack.allowed.has(id),
    );

  return {
    themeMap: { themes, unthemedSourceIds: unthemed },
    contradictions: { contradictions },
    gapAnalysis: {
      gaps: gaps.value,
      justification: justification.value,
      matchesResearchQuestion:
        typeof rawGaps?.matchesResearchQuestion === "boolean"
          ? rawGaps.matchesResearchQuestion
          : null,
      mismatchExplanation: mismatch.value,
    },
  };
}

/**
 * One synthesis run.
 *
 * The retry loop is the coach's, for the same reason: a response that cited by
 * name or came back unreadable is a *prompt* problem rather than a provider
 * problem, so the same chain is asked more firmly rather than rotated.
 */
export async function runSynthesis(
  input: SynthesisInput,
  preferredProvider?: PreferredProvider,
  degradedGrounding = false,
): Promise<SynthesisRun> {
  const attempts = orderAttemptsByPreference(buildAttempts(), preferredProvider);

  if (attempts.length === 0) {
    throw new Error(
      "No AI provider is configured yet. Add GEMINI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY before synthesising.",
    );
  }

  let sawBareCitation = false;
  let citationExamples: string[] = [];

  for (const strict of [false, true]) {
    const prompt = buildSynthesisPrompt(input, { strict });
    // Everything in the prompt that is not card *text*: the rules, the question,
    // the key descriptions, the "N sources" header and the `[Sn]` delimiters.
    //
    // Measured with the cards **present but empty** rather than with an empty
    // pack, so the header and delimiters are counted and the prompt's shape is
    // the one actually being sized. See the longer note on the outline side.
    const overheadChars = buildSynthesisPrompt(
      {
        ...input,
        packed: input.packed.map((source) => ({ ...source, text: "" })),
      },
      { strict },
    ).length;
    const failures: ProviderFailure[] = [];
    let tooLarge: PackTooLarge | null = null;
    let sizeRefusals = 0;

    for (const attempt of attempts) {
      // Before the request, not after its rejection (#105). A pack cannot be
      // trimmed the way a paper can — every card is a source the analysis has to
      // see — so this is a refusal rather than a resize.
      const fit = checkPackFits({
        promptChars: prompt.length,
        overheadChars,
        sourceCount: input.packed.length,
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

      let validated: ReturnType<typeof validateResponse>;

      try {
        validated = validateResponse(raw, input.pack);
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
          `[research.synthesis] ${attempt.label} returned an unusable shape — retrying with the stricter prompt.`,
        );
        break;
      }

      return {
        ...validated,
        provider: attempt.provider,
        model: attempt.model,
        degradedGrounding,
      };
    }

    if (failures.length === attempts.length) {
      console.error(
        "[research.synthesis] provider failures:",
        failures
          .map(({ label, error }) => `${label}: ${toMessage(error)}`)
          .join(" | "),
      );

      // When *every* provider refused on size, the actionable sentence is the
      // source count rather than "try again" — waiting cannot make a prompt
      // smaller. Only this layer knows what a source is, which is why the
      // message is built here and not in provider-errors.ts.
      //
      // `sizeRefusals === attempts.length` rather than "any refusal was a size
      // one": the usual free-tier mix is Groq refusing on size *alongside*
      // OpenRouter being busy, and there the chain's message is the honest one,
      // because waiting really can fix the second half.
      if (tooLarge && sizeRefusals === attempts.length) {
        throw packTooLargeChainError(tooLarge, "synthesise");
      }

      // By cause, not one sentence for all of them. On the free path the usual
      // mix is Groq refusing an eleven-card pack as too large (it cannot be
      // trimmed the way a paper can — every card is a source the analysis
      // must see) alongside OpenRouter being busy, and only the second is
      // fixed by waiting.
      throw providerChainError(failures, "synthesise these sources");
    }
  }

  if (sawBareCitation) {
    throw new BareCitationError(citationExamples);
  }

  throw new Error(
    "The synthesis came back unreadable, twice in a row. Nothing was saved and your previous result is untouched — try again in a moment.",
  );
}
