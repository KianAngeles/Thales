import "server-only";

import { STUDY_MATERIAL_RULE } from "@/src/lib/ai/prompt/study-material";
import { attemptsForTurn } from "@/src/lib/ai/turn-attempts";
import type { PreferredProvider } from "@/src/features/settings/domain/defaults";
import {
  CHECK_CRITIQUE_KINDS,
  MODEL_CRITIQUE_KINDS,
  type CritiqueFinding,
  type CritiqueKind,
  type CritiqueReport,
} from "@/src/features/research/domain/critique";
import {
  classifySectionCitations,
  PACK_MARKER_PATTERN,
  SOURCE_MARKER_PATTERN,
} from "@/src/features/research/domain/section-text";
import {
  findBareCitations,
  logValidation,
  validateSectionProse,
} from "@/src/features/research/server/citation-validation";
import {
  buildAttempts,
  runWithRetry,
} from "@/src/features/research/server/generation-chain";
import {
  renderPack,
  type SectionPackResult,
} from "@/src/features/research/server/source-pack";
import { sectionLine, type DraftSection } from "@/src/features/research/server/drafting";

// R5-6: critique — the student's text read back to them, with what is wrong.
//
// **Critique never writes** (grounding-and-citations.md §7), and that is a
// property of this module rather than a promise its callers keep:
//
// - It has no database access. Nothing here imports the Prisma client or a
//   writer, so it cannot read or write a row; test/research-critique.test.ts
//   runs it against a client that throws on any access at all.
// - It returns a `CritiqueReport`: findings about the student's own words, no
//   field shaped like section content, frozen. The one writer of section text
//   accepts only prose server/drafting.ts issued, and refuses this.
// - A finding's quote must be a span of the student's text, so model-authored
//   prose cannot arrive dressed as theirs; every note passes rule 5 and closure.
//
// It is available in every assist mode, coach_only included — it is the one
// thing a student on the strictest setting still gets — and it writes no text
// into the paper, so it never raises the D12 high-water mark, for Coach's
// reason. The citation half is R5-5's checks, without a model.

export type CritiqueInput = {
  section: DraftSection;
  /** From `assembleSectionPack`: the sources this section's claims are checked against. */
  sectionPack: SectionPackResult;
  /** The student's own text — `studentContent`. Never empty here. */
  studentText: string;
  /** Every source in the project, for classifying the student's citations. */
  projectSourceIds: ReadonlySet<string>;
  researchQuestion: string | null;
  field: string | null;
  level: string;
  paperType: string;
};

/** What the prompt is built from. The project's other sources never reach it. */
export type CritiquePromptInput = Omit<CritiqueInput, "projectSourceIds">
  & Partial<Pick<CritiqueInput, "projectSourceIds">>;

/** A few findings with a short note each: well inside 2,048 tokens. */
const CRITIQUE_MAX_OUTPUT_TOKENS = 2_048;

/** Any bracketed token: a citation marker, or a placeholder the prompt added. */
const BRACKETED = /\[[^\]\n]*\]/g;

function paragraphsOf(text: string): string[] {
  return text
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph.length > 0);
}

/** Text compared by its words alone: brackets removed, whitespace collapsed. */
function bare(text: string): string {
  return text
    .replace(BRACKETED, " ")
    .replace(/\s+/g, " ")
    .replace(/\s+([.,;:!?])/g, "$1")
    .trim();
}

/** 1-based paragraph holding the character at `offset` in the student's text. */
function paragraphAt(text: string, offset: number): number {
  return text.slice(0, offset).split(/\n\s*\n/).length;
}

// --- The citation half, without a model -------------------------------------

const CHECK_NOTES: Record<(typeof CHECK_CRITIQUE_KINDS)[number], string> = {
  "unresolved-citation":
    "This citation doesn't point to a source in your library. Insert it with the citation picker, or add the source to the project first.",
  "unchecked-citation":
    "This source isn't assigned to this section, so critique couldn't check your claim against it. Assign it to the section to have it checked.",
  "named-source":
    "This names a source in your text. Cite it with the citation picker instead, so it links to your library and the export can format it.",
};

/**
 * Citation findings from R5-5's checks, in the order they appear. A report,
 * not an error: the student's text is never changed.
 */
export function citationFindings(
  studentText: string,
  projectSourceIds: ReadonlySet<string>,
  sectionSourceIds: ReadonlySet<string>,
): CritiqueFinding[] {
  const located: Array<{ offset: number; finding: CritiqueFinding }> = [];
  const add = (kind: (typeof CHECK_CRITIQUE_KINDS)[number], quote: string) => {
    const offset = studentText.indexOf(quote);

    located.push({
      offset,
      finding: {
        kind,
        paragraph: offset >= 0 ? paragraphAt(studentText, offset) : null,
        quote,
        note: CHECK_NOTES[kind],
      },
    });
  };

  const { resolved, unresolved } = classifySectionCitations(studentText, projectSourceIds);

  for (const id of resolved) {
    if (!sectionSourceIds.has(id)) {
      add("unchecked-citation", `[@${id}]`);
    }
  }

  for (const marker of unresolved) {
    add("unresolved-citation", `[${marker}]`);
  }

  for (const named of new Set(findBareCitations(studentText))) {
    add("named-source", named);
  }

  return located.sort((a, b) => a.offset - b.offset).map(({ finding }) => finding);
}

// --- The prompt ---------------------------------------------------------------

const CITATION_RULES = [
  "- The section's sources are numbered. Refer to one ONLY as [S1], [S2] and so on.",
  "- NEVER write an author name, a year, or a title in a note. A source the student names in their text is reported separately.",
];

const CITATION_STRICT_PREFIX = [
  "IMPORTANT: a previous attempt was rejected because a note cited a source by name instead of by number.",
  "Write [S1], [S2] and nothing else in every citation position. No authors. No years. No titles.",
];

/**
 * The student's text as the model sees it: paragraphs numbered, a citation to
 * one of this section's sources shown as its `[Sn]`, any other citation as a
 * placeholder. The model never sees a stable `[@id]`, so it has nothing to
 * copy into a note but a number it was given (grounding-and-citations.md §1).
 */
function studentTextForPrompt(input: CritiquePromptInput): string {
  const indexById = new Map(input.sectionPack.packed.map((entry) => [entry.id, entry.index]));

  return paragraphsOf(input.studentText)
    .map((paragraph, index) => {
      // Stray `[Sn]` first: it means nothing in a section. The `[Sn]` this
      // step then writes for the student's own citations must not be caught
      // by that same pattern.
      const shown = paragraph
        .replace(PACK_MARKER_PATTERN, "[an unresolved citation]")
        .replace(SOURCE_MARKER_PATTERN, (_marker, id: string) => {
          const position = indexById.get(id);

          return position ? `[S${position}]` : "[a source not assigned to this section]";
        });

      return `¶${index + 1}: ${shown}`;
    })
    .join("\n");
}

export function buildCritiquePrompt(
  input: CritiquePromptInput,
  options: { strict: boolean },
): string {
  const { section, sectionPack } = input;

  return [
    ...(options.strict ? CITATION_STRICT_PREFIX : []),
    "You are reviewing one section a student wrote for their own paper. You do not rewrite it. You point out problems for them to fix themselves.",
    STUDY_MATERIAL_RULE,
    `Research question: ${input.researchQuestion ?? "(not yet saved)"}`,
    // Named as a part of its chapter when it is one (piece 2a).
    `${sectionLine({ ...section, wordTarget: null })} Level: ${input.level}. Paper type: ${input.paperType}.`,
    "Report only these kinds of problem:",
    '- "unsupported-claim": a claim about the literature with no citation, or one its cited source does not support.',
    '- "citation-mismatch": a cited source\'s notes do not say what the sentence claims.',
    '- "no-topic-sentence": a paragraph with no sentence stating its point. Leave "quote" empty.',
    '- "hedging": stacked or needless qualifiers that weaken a point.',
    '- "tense-drift": the tense changes without reason within a passage.',
    "Rules:",
    '- "quote" is the exact words from the student\'s text the problem is in, without citation markers, or empty for a whole paragraph.',
    '- "note" says what is wrong and why, addressed to the student. NEVER write a replacement sentence or a rewrite, and never text they could paste into their paper.',
    ...CITATION_RULES,
    "- Report only real problems. An empty list is a good answer.",
    '- Return JSON: {"findings": [{"kind": "...", "paragraph": 1, "quote": "...", "note": "..."}]}.',
    sectionPack.packed.length > 0
      ? `The sources assigned to this section (${sectionPack.packed.length}) — the student's notes on each paper:\n${renderPack(sectionPack.packed)}`
      : "No sources are assigned to this section, so a claim about the literature cannot be checked against one.",
    "The student's text, paragraph by paragraph:",
    studentTextForPrompt(input),
  ].join("\n");
}

/** The student's text is priced in steps this long, rounded up. */
const PRICED_TEXT_STEP = 2_000;

/**
 * One critique request's size, for its price and the meter's hold.
 *
 * Everything but the student's text at its exact length, and the text in steps:
 * priced to the character, every saved edit would move the price on the button.
 */
export function critiqueRequestSize(input: CritiquePromptInput) {
  const text = Math.ceil(input.studentText.length / PRICED_TEXT_STEP) * PRICED_TEXT_STEP;

  return {
    promptChars: buildCritiquePrompt({ ...input, studentText: "" }, { strict: true }).length + text,
    maxOutputTokens: CRITIQUE_MAX_OUTPUT_TOKENS,
  };
}

// --- Validation ---------------------------------------------------------------

const MODEL_KINDS: ReadonlySet<string> = new Set(MODEL_CRITIQUE_KINDS);

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * A critique answer, held to what critique is allowed to say.
 *
 * A finding survives only if its kind is one critique reports, its quote is a
 * span of the student's own text (or empty), and its note — validated like any
 * generated string, rule 5 throwing `BareCitationError` — is not empty.
 * Returns null for an answer with no findings list at all.
 */
export function validateCritiqueResponse(
  raw: unknown,
  input: CritiqueInput,
): { findings: CritiqueFinding[] } | null {
  const record = asRecord(raw);

  if (!record || !Array.isArray(record.findings)) {
    return null;
  }

  const paragraphCount = paragraphsOf(input.studentText).length;
  const studentWords = bare(input.studentText);
  const findings: CritiqueFinding[] = [];

  record.findings.forEach((entry, index) => {
    const item = asRecord(entry);

    if (!item || typeof item.kind !== "string" || !MODEL_KINDS.has(item.kind)) {
      return;
    }

    const quote = bare(typeof item.quote === "string" ? item.quote : "");

    if (quote.length > 0 && !studentWords.includes(quote)) {
      return;
    }

    const noteResult = validateSectionProse(
      typeof item.note === "string" ? item.note : "",
      input.sectionPack.pack,
    );

    logValidation(`critique findings[${index}].note`, noteResult);

    if (noteResult.value.length === 0) {
      return;
    }

    const paragraph =
      typeof item.paragraph === "number" &&
      Number.isInteger(item.paragraph) &&
      item.paragraph >= 1 &&
      item.paragraph <= paragraphCount
        ? item.paragraph
        : null;

    findings.push({
      kind: item.kind as CritiqueKind,
      paragraph,
      quote,
      note: noteResult.value,
    });
  });

  return { findings };
}

// --- Running ------------------------------------------------------------------

const CRITIQUE_SCHEMA = {
  type: "object",
  properties: {
    findings: {
      type: "array",
      items: {
        type: "object",
        properties: {
          kind: { type: "string", enum: [...MODEL_CRITIQUE_KINDS] },
          paragraph: { type: "integer" },
          quote: { type: "string" },
          note: { type: "string" },
        },
        required: ["kind", "paragraph", "quote", "note"],
      },
    },
  },
  required: ["findings"],
} as const;

/**
 * Critique one section. Reads, reports, writes nothing.
 *
 * The model's findings come first in each paragraph, then the citation checks;
 * a finding about the whole text sorts last.
 */
export async function runSectionCritique(
  input: CritiqueInput,
  preferredProvider?: PreferredProvider,
): Promise<CritiqueReport> {
  const result = await runWithRetry<CritiqueFinding[]>({
    prompt: (strict) => buildCritiquePrompt(input, { strict }),
    overhead: (strict) =>
      buildCritiquePrompt(
        {
          ...input,
          sectionPack: {
            ...input.sectionPack,
            packed: input.sectionPack.packed.map((source) => ({ ...source, text: "" })),
          },
        },
        { strict },
      ),
    sourceCount: input.sectionPack.packed.length,
    attempts: await attemptsForTurn(
      buildAttempts(CRITIQUE_SCHEMA, "research_section_critique", CRITIQUE_MAX_OUTPUT_TOKENS),
      preferredProvider,
    ),
    judge: (raw) => {
      const validated = validateCritiqueResponse(raw, input);

      return validated
        ? { accept: validated.findings }
        : { retry: "returned an unusable critique — retrying with the stricter prompt." };
    },
    unreadable:
      "The critique came back unreadable, twice in a row. Nothing in your section changed — try again in a moment.",
    logTag: "research.critique",
  });

  const sectionSourceIds = new Set(input.sectionPack.packed.map((entry) => entry.id));
  const findings = [
    ...result.value,
    ...citationFindings(input.studentText, input.projectSourceIds, sectionSourceIds),
  ]
    .map((finding, order) => ({ finding, order }))
    .sort(
      (a, b) =>
        (a.finding.paragraph ?? Number.MAX_SAFE_INTEGER) -
          (b.finding.paragraph ?? Number.MAX_SAFE_INTEGER) || a.order - b.order,
    )
    .map(({ finding }) => Object.freeze({ ...finding }));

  return Object.freeze({
    kind: "critique" as const,
    findings: Object.freeze(findings),
    provider: result.provider,
    model: result.model,
  });
}
