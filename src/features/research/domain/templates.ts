import {
  ResearchLevel,
  ResearchPaperType,
  ResearchTemplate,
} from "@prisma/client";
import { MAX_SECTION_WORD_TARGET } from "@/src/features/research/domain/limits";

// The three paper shapes, as data.
//
// `PRODUCT.md` and the plan both insist these are data rather than a hardcoded
// prompt, which is why a template change is an edit to this file and not a
// migration: `ResearchSection.slot` is a String precisely so a student can add
// a section no template ever named.
//
// Nothing consumes these until R4, which creates one section row per slot with
// `createMany` behind `@@unique([projectId, order])`. That is why `order` is
// asserted to be gapless and why the slot keys must stay unique — a duplicate
// here is a failed insert there, and a gap is a hole in the outline.

export type ResearchTemplateSlot = {
  /**
   * Stable key written to `ResearchSection.slot`. Lower-case and hyphenated,
   * never the display title: renaming a heading must not orphan the rows that
   * point at it.
   */
  slot: string;
  /** The heading a student sees, and the default section title. */
  title: string;
  /** Position within the paper, zero-based and consecutive. */
  order: number;
  /**
   * What this section is for, structurally.
   *
   * **`ADVICE` level, and that is a hard line** (`grounding-and-citations.md`
   * §3). Every sentence here is about how a paper is built — true of any
   * introduction in any field — and none of it says anything about the
   * student's literature. It ships as a constant precisely so it cannot drift
   * into a field-specific claim: a model never writes this text, and the brief
   * generator is handed it as the section's purpose rather than asked to invent
   * one.
   */
  purpose: string;
  /**
   * What belongs in a different section instead.
   *
   * Phrased as a redirection rather than a prohibition, because the mistake it
   * catches is almost always misplacement rather than error — a student putting
   * their findings in the introduction has written something usable in the
   * wrong chapter.
   */
  avoid: string;
  /**
   * Share of the paper's total word target.
   *
   * A starting split, not a rule, and asserted to sum to 1 across each
   * template so the per-section targets add up to the total a student is shown.
   */
  wordShare: number;
};

function slots(
  entries: ReadonlyArray<Omit<ResearchTemplateSlot, "order">>,
): ReadonlyArray<ResearchTemplateSlot> {
  // Order is derived rather than written out, so inserting a section in the
  // middle cannot leave a duplicate or a gap behind.
  return entries.map((entry, index) => ({ ...entry, order: index }));
}

export const RESEARCH_TEMPLATES: Record<
  ResearchTemplate,
  ReadonlyArray<ResearchTemplateSlot>
> = {
  /** The scientific article shape. */
  [ResearchTemplate.IMRAD]: slots([
    {
      slot: "introduction",
      title: "Introduction",
      purpose:
        "Establish the problem, show why it matters, and narrow to the specific question this paper answers. Ends with the question or hypothesis stated outright.",
      avoid:
        "Reporting your own results, or reviewing the literature at length — an IMRaD introduction cites the literature to frame the gap, and the detailed review belongs in a paper of its own.",
      wordShare: 0.2,
    },
    // Key matches the other templates on purpose; only the title is IMRaD's.
    {
      slot: "methodology",
      title: "Methods",
      purpose:
        "Describe what you did in enough detail that another researcher could repeat it: design, participants, instruments, procedure, and how the data were analysed.",
      avoid:
        "Interpreting anything. Methods says what was done, not what it showed or what it means.",
      wordShare: 0.25,
    },
    {
      slot: "results",
      title: "Results",
      purpose:
        "Report what the data show, in the order the questions were asked. Tables and figures carry the numbers; the text points to what is in them.",
      avoid:
        "Explaining why the results came out this way, or comparing them to other studies — both belong in the discussion.",
      wordShare: 0.25,
    },
    {
      slot: "discussion",
      title: "Discussion",
      purpose:
        "Interpret the results against the question and the literature, state the limitations honestly, and say what should follow from this.",
      avoid:
        "Introducing results that were not reported above, and overstating what a single study can establish.",
      wordShare: 0.3,
    },
  ]),

  /** The format many institutions require of an undergraduate thesis. */
  [ResearchTemplate.FIVE_CHAPTER]: slots([
    {
      slot: "introduction",
      title: "The Problem and Its Setting",
      purpose:
        "Set out the background, the statement of the problem with its sub-questions, the scope and delimitations, and why the study matters to the people it concerns.",
      avoid:
        "Reviewing the literature in depth — that is Chapter 2 — and describing your method, which is Chapter 3.",
      wordShare: 0.2,
    },
    {
      slot: "rrl",
      title: "Review of Related Literature",
      purpose:
        "Organise the literature by theme rather than by paper, show where studies agree and disagree, and end at the gap your question addresses.",
      avoid:
        "A chain of one-paragraph summaries in the order you happened to read them. A review that could be reordered without loss has not synthesised anything.",
      wordShare: 0.25,
    },
    {
      slot: "methodology",
      title: "Research Methodology",
      purpose:
        "Justify the design, describe the respondents and how they were sampled, the instrument and how it was validated, the data-gathering procedure, the analysis plan, and the ethical safeguards.",
      avoid:
        "Presenting findings, and asserting that a method is appropriate without saying what makes it so for this question.",
      wordShare: 0.2,
    },
    {
      slot: "results",
      title: "Results and Discussion",
      purpose:
        "Present the findings per sub-question and interpret each against the literature reviewed in Chapter 2.",
      avoid:
        "Repeating the methodology, and introducing literature that Chapter 2 never mentioned.",
      wordShare: 0.25,
    },
    {
      slot: "conclusion",
      title: "Summary, Conclusions, and Recommendations",
      purpose:
        "Summarise what was asked and what was found, draw conclusions that answer the sub-questions directly, and recommend what follows — for practice and for further study.",
      avoid:
        "New findings, new literature, and recommendations the data do not support.",
      wordShare: 0.1,
    },
  ]),

  /**
   * Chapters 1-3 only. A proposal is written before the study runs, so it has
   * no results to report and nothing to conclude — offering those slots would
   * invite a student to write the two chapters they cannot yet have.
   */
  [ResearchTemplate.PROPOSAL]: slots([
    {
      slot: "introduction",
      title: "The Problem and Its Setting",
      purpose:
        "Set out the background, the statement of the problem with its sub-questions, the scope and delimitations, and the significance of the proposed study.",
      avoid:
        "Any claim about what you will find. A proposal argues that a question is worth answering, not that it already has an answer.",
      wordShare: 0.3,
    },
    {
      slot: "rrl",
      title: "Review of Related Literature",
      purpose:
        "Organise the literature by theme, show where it agrees and disagrees, and end at the gap this study would fill.",
      avoid:
        "A sequence of summaries with no argument running through them.",
      wordShare: 0.4,
    },
    {
      slot: "methodology",
      title: "Research Methodology",
      purpose:
        "Set out the design you intend to use, the respondents and sampling plan, the instrument and how it will be validated, the procedure, the analysis plan, and the ethical safeguards.",
      avoid:
        "The past tense. Nothing has been collected yet, and a proposal written as though it had cannot be evaluated as a plan.",
      wordShare: 0.3,
    },
  ]),
};

/**
 * The slot whose brief carries methodology guidance.
 *
 * One key across all three templates — the display title varies by tradition,
 * the key never does, and `research-templates.test.ts` pins that. A per-template
 * spelling would mean this lookup silently missed whichever template spelled it
 * differently.
 */
export const METHODOLOGY_SLOT = "methodology";

/** Whether this section is the one methodology guidance belongs on. */
export function isMethodologySlot(slot: string): boolean {
  return slot === METHODOLOGY_SLOT;
}

/**
 * A slot key for a section the student added themselves.
 *
 * Derived from the title rather than typed, because a slot is a key and nothing
 * a student writes belongs in one. Prefixed `custom-` for two reasons: a student
 * naming their section "Methodology" must not silently acquire the methodology
 * guidance a template slot carries, and a key that cannot collide with a
 * template's is a key a later template change cannot break.
 *
 * ## The suffix has to be unique, not merely present
 *
 * `slot` is not unique in the database, so nothing stops two sections sharing
 * one — but `validateBriefs` indexes its targets by slot, in a `Map`. Two
 * sections with the same slot collapse to one entry there, and the consequence
 * is not a visible error: one section silently never receives a generated brief,
 * while the other receives it twice.
 *
 * **A positional suffix is therefore wrong**, and this originally took the
 * section count. Counts are reused: add "Appendix" as the fifth section and it
 * becomes `custom-appendix-4`; delete any other section and add "Appendix"
 * again, and the count is 4 once more. The caller passes a value that is unique
 * per section instead — see `addSectionAction`.
 *
 * The suffix also keeps two custom sections apart when their titles normalise to
 * the same thing: "Definition of Terms" and "Definition of terms!" both reduce
 * to `definition-of-terms`.
 */
export function deriveSlot(title: string, suffix: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);

  return `custom-${base || "section"}-${suffix}`;
}

/**
 * A default total word target, by level and paper type.
 *
 * **A starting number, not a requirement**, and deliberately not a column:
 * institutions differ, supervisors differ, and storing a target the student
 * never set would present our guess as their commitment. The outline shows the
 * per-section split against this total so the shape of the paper is legible
 * before a word is written, and a student who needs a different total is
 * editing section targets by hand — which is a smaller lie than a wrong number
 * saved to their project.
 *
 * `Record<Enum, …>` in both directions so adding a level or a paper type fails
 * the build here rather than silently falling back.
 */
const LEVEL_WORD_TARGETS: Record<ResearchLevel, number> = {
  [ResearchLevel.SENIOR_HIGH]: 5_000,
  [ResearchLevel.UNDERGRADUATE]: 12_000,
  [ResearchLevel.GRADUATE]: 20_000,
};

/**
 * How much the paper type moves that total.
 *
 * A proposal is chapters 1-3, so it is roughly half a finished thesis; a term
 * paper is a different kind of object again. Multipliers rather than a second
 * table, because the level is what sets the scale and the type adjusts it.
 */
const PAPER_TYPE_MULTIPLIERS: Record<ResearchPaperType, number> = {
  [ResearchPaperType.THESIS]: 1,
  [ResearchPaperType.CAPSTONE]: 1,
  [ResearchPaperType.TERM_PAPER]: 0.5,
  [ResearchPaperType.RESEARCH_PROPOSAL]: 0.5,
};

export function defaultWordTarget(
  level: ResearchLevel,
  paperType: ResearchPaperType,
): number {
  // Rounded to the nearest hundred: a target of 5,983 words reads as a
  // calculation the student is being held to rather than a round starting point.
  const raw = LEVEL_WORD_TARGETS[level] * PAPER_TYPE_MULTIPLIERS[paperType];

  return Math.round(raw / 100) * 100;
}

/**
 * One section's share of the total, as whole words.
 *
 * Rounded to fifty, for the same reason the total is rounded to a hundred.
 * Returns null for a non-positive total so a section carries no target at all
 * rather than a target of zero, which a student would read as "write nothing".
 */
export function sectionWordTarget(
  wordShare: number,
  total: number,
): number | null {
  if (total <= 0) {
    return null;
  }

  return Math.max(50, Math.round((wordShare * total) / 50) * 50);
}

/**
 * The word target for a section the student added by hand — #109.
 *
 * A template section gets an apportioned share of the paper. A custom section
 * has no share, and before this it got nothing at all: the add dialog never
 * sent the field the action read, so the row was written with null and the
 * number input rendered empty on the one section the student created
 * themselves.
 *
 * **Derived rather than asked for**, because the moment a student types
 * "Definition of Terms" is the moment they know least about how long it will
 * be. A field in the dialog would be the kind a student skips, which leaves
 * the same empty box with one more thing to ignore in front of it.
 *
 * The **average of what is already there**, rather than a re-apportionment of
 * the whole outline. Re-apportioning would silently rewrite targets the
 * student may have set by hand, and a number they chose is worth more than a
 * number that makes the arithmetic tidy. It also keeps the board's
 * "N words across M sections" line honest — an untargeted section quietly
 * breaks it by adding to the count and nothing to the total.
 *
 * Null only when there is nothing to go on at all: no targeted sections and
 * no project total. A section with no target beats one told to write nothing,
 * which is the reasoning `sectionWordTarget` already uses.
 */
export function addedSectionWordTarget(
  existingTargets: Array<number | null>,
  projectTotal: number,
): number | null {
  const set = existingTargets.filter(
    (target): target is number => typeof target === "number" && target > 0,
  );

  const raw =
    set.length > 0
      ? set.reduce((sum, target) => sum + target, 0) / set.length
      : // Nothing to average: an equal share of the paper across the sections
        // there would be once this one lands.
        projectTotal / (existingTargets.length + 1);

  if (!Number.isFinite(raw) || raw <= 0) {
    return null;
  }

  // Capped at what the inline editor accepts. A target the student could not
  // then edit without the form rejecting their own row would be a trap.
  return Math.min(
    MAX_SECTION_WORD_TARGET,
    Math.max(50, Math.round(raw / 50) * 50),
  );
}

/**
 * The slots for a template, as a fresh array.
 *
 * Copied on the way out because the templates are module-level constants: a
 * caller that sorted or spliced the returned array in place would change the
 * shape of every project created afterwards in that process.
 */
export function getTemplateSlots(
  template: ResearchTemplate,
): ResearchTemplateSlot[] {
  return RESEARCH_TEMPLATES[template].map((slot) => ({ ...slot }));
}
