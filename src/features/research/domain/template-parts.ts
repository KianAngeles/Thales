import { ResearchTemplate } from "@prisma/client";
import { readHypotheses, readSubQuestions } from "@/src/features/research/domain/project-fields";

// The parts each chapter of each template starts with, as data
// (docs/superpowers/specs/2026-12-04-research-chat-workspace-design.md §2).
//
// The same rules as the chapter slots in `templates.ts`: `purpose` and `avoid`
// are **ADVICE level** (grounding-and-citations.md §3) — structural, true of
// any paper in any field, and never a claim about anyone's literature. They
// ship as constants so a model never writes them.
//
// Keyed by chapter slot, which is stable across templates ("methodology" is
// the methods chapter in all three). Part slots are unique within a chapter
// and never "opening", which belongs to the part a migrated or hand-added
// chapter starts with.

export type TemplatePart = {
  slot: string;
  title: string;
  purpose: string;
  avoid: string;
  /** Share of the chapter's word target. Each chapter's list sums to 1. */
  wordShare: number;
  /**
   * When the part is created with the chapter:
   * - always: every time;
   * - has-hypotheses: only when the Question phase has a hypothesis filled in;
   * - menu-only: never; the Add-part menu offers it;
   * - per-sub-question: one part per specific question, or one "Findings".
   */
  when: "always" | "has-hypotheses" | "menu-only" | "per-sub-question";
};

export const OPENING_PART = { slot: "opening", title: "Chapter opening" } as const;

const FINDINGS_TITLE_MAX = 80;

const findings: TemplatePart = {
  slot: "findings",
  title: "Findings",
  purpose: "Report and interpret what the data show for one specific question, in the order the questions were asked.",
  avoid: "Answering several questions at once here, because each question gets its own part.",
  wordShare: 1,
  when: "per-sub-question",
};

const problemChapter: readonly TemplatePart[] = [
  {
    slot: "background",
    title: "Background of the Study",
    purpose: "Lead the reader from the wide context of the problem down to the specific situation this study examines.",
    avoid: "Reviewing studies one by one, which is the work of the literature review chapter.",
    wordShare: 0.2,
    when: "always",
  },
  {
    slot: "problem-statement",
    title: "Statement of the Problem",
    purpose: "State the general problem and the specific questions the study answers, each one answerable by the method.",
    avoid: "Questions the study cannot answer with the data it plans to gather.",
    wordShare: 0.12,
    when: "always",
  },
  {
    slot: "objectives",
    title: "Objectives",
    purpose: "Restate what the study sets out to do as a general objective with specific objectives that match the questions.",
    avoid: "Objectives that do not line up one to one with the specific questions.",
    wordShare: 0.06,
    when: "menu-only",
  },
  {
    slot: "hypotheses",
    title: "Hypotheses",
    purpose: "State the testable predictions the study will accept or reject, each tied to a specific question.",
    avoid: "Hypotheses for questions that are descriptive and test nothing.",
    wordShare: 0.06,
    when: "has-hypotheses",
  },
  {
    slot: "theoretical-framework",
    title: "Theoretical Framework",
    purpose: "Name the theory or theories the study rests on and explain how each one shapes the questions.",
    avoid: "Listing theories that the rest of the paper never uses.",
    wordShare: 0.12,
    when: "always",
  },
  {
    slot: "conceptual-framework",
    title: "Conceptual Framework",
    purpose: "Show how the study's variables or stages relate to each other, usually as a diagram with a short explanation.",
    avoid: "Variables that the method never measures.",
    wordShare: 0.12,
    when: "always",
  },
  {
    slot: "scope-delimitations",
    title: "Scope and Delimitations",
    purpose: "Say what the study covers and the boundaries it sets on purpose, with the reason for each boundary.",
    avoid: "Presenting limitations you only discovered afterwards as choices you made at the start.",
    wordShare: 0.1,
    when: "always",
  },
  {
    slot: "significance",
    title: "Significance of the Study",
    purpose: "Explain who benefits from the findings and how each group would use them.",
    avoid: "Benefits so general that they would fit any study on any topic.",
    wordShare: 0.1,
    when: "always",
  },
  {
    slot: "definition-of-terms",
    title: "Definition of Terms",
    purpose: "Define the key terms as this study uses them, giving operational meanings where a term is measured.",
    avoid: "Dictionary definitions of words the reader already understands.",
    wordShare: 0.12,
    when: "always",
  },
];

const literatureChapter: readonly TemplatePart[] = [
  {
    slot: "themes",
    title: "Themes",
    purpose: "Organise the literature by theme, showing where studies agree and where they disagree.",
    avoid: "Summarising one paper per paragraph in the order you read them.",
    wordShare: 0.7,
    when: "always",
  },
  {
    slot: "synthesis",
    title: "Synthesis",
    purpose: "Draw the themes together into what the literature as a whole establishes and what it leaves open.",
    avoid: "Repeating the themes without saying how they connect.",
    wordShare: 0.15,
    when: "always",
  },
  {
    slot: "research-gap",
    title: "Research Gap",
    purpose: "State the specific gap the literature leaves and show that this study's questions address it.",
    avoid: "Claiming that nothing has ever been written on the topic.",
    wordShare: 0.15,
    when: "always",
  },
];

const methodologyChapter: readonly TemplatePart[] = [
  {
    slot: "research-design",
    title: "Research Design",
    purpose: "Name the design and explain why it suits the study's questions.",
    avoid: "Naming a design without saying what makes it right for these questions.",
    wordShare: 0.15,
    when: "always",
  },
  {
    slot: "locale",
    title: "Locale of the Study",
    purpose: "Describe where the study takes place and why that setting fits the problem.",
    avoid: "Background on the place that has no bearing on the study.",
    wordShare: 0.1,
    when: "always",
  },
  {
    slot: "respondents-sampling",
    title: "Respondents and Sampling",
    purpose: "Describe the population, the sample size and the sampling technique, with the reason for each.",
    avoid: "A sample size given without saying how it was decided.",
    wordShare: 0.15,
    when: "always",
  },
  {
    slot: "research-instrument",
    title: "Research Instrument",
    purpose: "Describe the instrument, its parts and how each part answers a specific question.",
    avoid: "Items that do not connect to any of the specific questions.",
    wordShare: 0.15,
    when: "always",
  },
  {
    slot: "instrument-validation",
    title: "Validation of the Instrument",
    purpose: "Explain how the instrument was checked for validity and reliability, and by whom.",
    avoid: "Calling the instrument valid without describing how that was established.",
    wordShare: 0.1,
    when: "always",
  },
  {
    slot: "data-gathering",
    title: "Data Gathering Procedure",
    purpose: "Set out the steps of collecting the data in order, from permissions to retrieval.",
    avoid: "Analysis steps, which belong in the statistical treatment.",
    wordShare: 0.15,
    when: "always",
  },
  {
    slot: "data-analysis",
    title: "Statistical Treatment / Data Analysis",
    purpose: "State the analysis or statistical tool used for each specific question and why it fits that question.",
    avoid: "A list of tools that is never matched to the questions.",
    wordShare: 0.12,
    when: "always",
  },
  {
    slot: "ethical-considerations",
    title: "Ethical Considerations",
    purpose: "Explain how consent, confidentiality and the respondents' welfare are protected.",
    avoid: "A promise of ethics without the specific safeguards behind it.",
    wordShare: 0.08,
    when: "always",
  },
];

const conclusionChapter: readonly TemplatePart[] = [
  {
    slot: "summary-of-findings",
    title: "Summary of Findings",
    purpose: "Summarise the key findings briefly, question by question.",
    avoid: "New findings that the results chapter never reported.",
    wordShare: 0.35,
    when: "always",
  },
  {
    slot: "conclusions",
    title: "Conclusions",
    purpose: "Answer each specific question directly, based on the findings.",
    avoid: "Conclusions that go further than the data support.",
    wordShare: 0.35,
    when: "always",
  },
  {
    slot: "recommendations",
    title: "Recommendations",
    purpose: "Recommend actions and further studies that follow from the conclusions.",
    avoid: "Recommendations that no finding of the study supports.",
    wordShare: 0.3,
    when: "always",
  },
];

export const TEMPLATE_PARTS: Record<ResearchTemplate, Record<string, readonly TemplatePart[]>> = {
  [ResearchTemplate.FIVE_CHAPTER]: {
    introduction: problemChapter,
    rrl: literatureChapter,
    methodology: methodologyChapter,
    results: [findings],
    conclusion: conclusionChapter,
  },
  [ResearchTemplate.PROPOSAL]: {
    introduction: problemChapter,
    rrl: literatureChapter,
    methodology: methodologyChapter,
  },
  [ResearchTemplate.IMRAD]: {
    introduction: [
      {
        slot: "background",
        title: "Background",
        purpose: "Establish the problem and why it matters, narrowing toward the gap this paper addresses.",
        avoid: "Reviewing the literature at length, which belongs in a review paper of its own.",
        wordShare: 0.6,
        when: "always",
      },
      {
        slot: "problem-and-aim",
        title: "Problem and Aim",
        purpose: "State the specific question or hypothesis and what this paper sets out to do about it.",
        avoid: "Reporting your own results before the methods have been described.",
        wordShare: 0.4,
        when: "always",
      },
    ],
    methodology: [
      {
        slot: "design",
        title: "Design",
        purpose: "Name the study design and explain why it answers the question.",
        avoid: "Interpreting anything, because methods say what was done and not what it showed.",
        wordShare: 0.2,
        when: "always",
      },
      {
        slot: "participants",
        title: "Participants",
        purpose: "Describe who took part, how they were recruited and how many there were.",
        avoid: "Results about the participants, which belong in the results.",
        wordShare: 0.2,
        when: "always",
      },
      {
        slot: "materials",
        title: "Materials",
        purpose: "Describe the instruments and materials in enough detail that another researcher could obtain or rebuild them.",
        avoid: "Brand detail that does not affect how the study could be repeated.",
        wordShare: 0.2,
        when: "always",
      },
      {
        slot: "procedure",
        title: "Procedure",
        purpose: "Set out what was done, step by step, in the order it was done.",
        avoid: "Justifying the design again, which the design part already does.",
        wordShare: 0.2,
        when: "always",
      },
      {
        slot: "analysis",
        title: "Analysis",
        purpose: "State how the data were analysed and which test answers which question.",
        avoid: "Reporting the outcomes of the tests, which belong in the results.",
        wordShare: 0.2,
        when: "always",
      },
    ],
    results: [findings],
    discussion: [
      {
        slot: "interpretation",
        title: "Interpretation",
        purpose: "Explain what the results mean for the question and how they compare with earlier studies.",
        avoid: "Introducing results that were not reported in the results.",
        wordShare: 0.5,
        when: "always",
      },
      {
        slot: "limitations",
        title: "Limitations",
        purpose: "State the study's limitations honestly and how each one bears on the conclusions.",
        avoid: "Listing limitations without saying what they mean for the findings.",
        wordShare: 0.25,
        when: "always",
      },
      {
        slot: "future-work",
        title: "Future Work",
        purpose: "Say what research should follow from this study and why.",
        avoid: "Suggestions that do not follow from what this study found or could not find.",
        wordShare: 0.25,
        when: "always",
      },
    ],
  },
};

function findingsTitle(question: string): string {
  const title = "Findings: " + question.trim().replace(/\s+/g, " ");

  return title.length <= FINDINGS_TITLE_MAX ? title : title.slice(0, FINDINGS_TITLE_MAX - 1).trimEnd() + "…";
}

/**
 * The parts a chapter is created with, word shares re-normalised over the
 * parts actually created so the chapter's parts sum to the chapter's target.
 * Empty for a chapter slot the template does not name (a custom chapter).
 */
export function startingParts(
  template: ResearchTemplate,
  chapterSlot: string,
  project: { hasHypothesis: boolean; subQuestions: readonly string[] },
  /**
   * The Synthesis theme names, when a new outline is made after Synthesis: the
   * literature chapter's "Themes" part becomes one part per theme (piece 2b).
   * Left out everywhere else, so "Add standard parts" never adds theme parts;
   * that is "Refresh from Synthesis".
   */
  themeNames: readonly string[] = [],
): { slot: string; title: string; wordShare: number }[] {
  const questions = project.subQuestions.map((question) => question.trim()).filter(Boolean);
  const themes = themeParts(themeNames);

  const created = (TEMPLATE_PARTS[template][chapterSlot] ?? []).flatMap((part) => {
    if (part.slot === THEMES_SLOT && themes.length > 0) {
      return themes.map((theme) => ({ ...theme, wordShare: part.wordShare / themes.length }));
    }

    switch (part.when) {
      case "always":
        return [{ slot: part.slot, title: part.title, wordShare: part.wordShare }];
      case "has-hypotheses":
        return project.hasHypothesis ? [{ slot: part.slot, title: part.title, wordShare: part.wordShare }] : [];
      case "menu-only":
        return [];
      case "per-sub-question":
        return questions.length === 0
          ? [{ slot: part.slot, title: part.title, wordShare: part.wordShare }]
          : questions.map((question, index) => ({
              slot: part.slot + "-" + (index + 1),
              title: findingsTitle(question),
              wordShare: part.wordShare / questions.length,
            }));
    }
  });

  const total = created.reduce((sum, part) => sum + part.wordShare, 0);

  return total > 0 ? created.map((part) => ({ ...part, wordShare: part.wordShare / total })) : created;
}

/** Every part the Add-part menu can offer for a chapter, menu-only ones included. */
export function menuParts(template: ResearchTemplate, chapterSlot: string): TemplatePart[] {
  return (TEMPLATE_PARTS[template][chapterSlot] ?? []).map((part) => ({ ...part }));
}

export type PartContext = {
  hasHypothesis: boolean;
  subQuestions: string[];
  /** The Synthesis theme names, for "Refresh from Synthesis"; absent without a theme map. */
  themeNames?: string[];
};

/** What `startingParts` needs to know about the project, from its stored Question phase. */
export function partContext(project: { subQuestions: unknown; hypotheses: unknown }): PartContext {
  const hypotheses = readHypotheses(project.hypotheses);

  return {
    hasHypothesis: Boolean(hypotheses.nullHypothesis.trim() || hypotheses.alternativeHypothesis.trim()),
    subQuestions: readSubQuestions(project.subQuestions).map((entry) => entry.question),
  };
}

export type ChapterMenu = {
  /** Template parts the chapter does not have yet, for the Add-part menu. */
  menu: { slot: string; title: string }[];
  /** How many starting parts "Add standard parts" would add; 0 hides it. */
  missingStandard: number;
  /**
   * "Refresh from Synthesis" (literature chapter) or "Refresh from questions"
   * (results chapter) and how many parts it would add; null hides it.
   */
  refresh: { kind: "synthesis" | "questions"; adds: number } | null;
};

/** The Add-part menu and the Add-standard-parts count for one chapter. */
export function chapterMenu(
  template: ResearchTemplate,
  chapterSlot: string,
  parts: readonly { slot: string; title: string }[],
  context: PartContext,
): ChapterMenu {
  const present = new Set(parts.map((part) => part.slot));

  return {
    menu: menuParts(template, chapterSlot)
      .filter((part) => !present.has(part.slot))
      .map(({ slot, title }) => ({ slot, title })),
    missingStandard: startingParts(template, chapterSlot, context).filter((part) => !present.has(part.slot)).length,
    refresh: refreshFor(chapterSlot, parts, context),
  };
}

function refreshFor(
  chapterSlot: string,
  parts: readonly { slot: string; title: string }[],
  context: PartContext,
): ChapterMenu["refresh"] {
  const adds =
    chapterSlot === LITERATURE_CHAPTER
      ? missingThemeParts(context.themeNames ?? [], parts).length
      : chapterSlot === RESULTS_CHAPTER
        ? missingFindingsParts(context.subQuestions, parts).length
        : 0;

  if (adds === 0) {
    return null;
  }

  return { kind: chapterSlot === LITERATURE_CHAPTER ? "synthesis" : "questions", adds };
}

// --- Piece 2b: chapter targets that add up; theme and findings parts --------

export const LITERATURE_CHAPTER = "rrl";
export const RESULTS_CHAPTER = "results";
const THEMES_SLOT = "themes";
const THEME_PREFIX = "theme-";
const THEME_SLUG_MAX = 40;

/** An Opening's share of its chapter once the chapter has other parts. */
export const OPENING_SHARE = 0.1;

/**
 * Every part's word target from its chapter's (piece 2b): a lone Opening gets
 * all of it; with other parts it gets OPENING_SHARE and the rest is split by
 * the parts' template shares, re-normalised over the parts that exist. A part
 * with no template share (custom) takes the mean of the others', or an even
 * split when none has one. Rounded per part, so the sum is within 1 word per
 * part of the chapter's target. Null targets throughout when the chapter has
 * none.
 */
export function splitChapterTarget(
  chapterTarget: number | null,
  parts: readonly { id: string; slot: string; templateShare: number | null }[],
): Map<string, number | null> {
  if (chapterTarget === null) {
    return new Map(parts.map((part) => [part.id, null]));
  }

  const openings = parts.filter((part) => part.slot === OPENING_PART.slot);
  const others = parts.filter((part) => part.slot !== OPENING_PART.slot);
  const openingTotal = others.length === 0 ? 1 : openings.length === 0 ? 0 : OPENING_SHARE;
  const known = others.flatMap((part) => (part.templateShare !== null && part.templateShare > 0 ? [part.templateShare] : []));
  const mean = known.length > 0 ? known.reduce((sum, share) => sum + share, 0) / known.length : 1;
  const weight = (part: { templateShare: number | null }) =>
    part.templateShare !== null && part.templateShare > 0 ? part.templateShare : mean;
  const totalWeight = others.reduce((sum, part) => sum + weight(part), 0);

  return new Map(
    parts.map((part) => {
      const share =
        part.slot === OPENING_PART.slot
          ? openingTotal / openings.length
          : ((1 - openingTotal) * weight(part)) / totalWeight;

      return [part.id, Math.round(chapterTarget * share)];
    }),
  );
}

/**
 * Each existing part's template share, for splitChapterTarget: its own entry
 * in the template; a Findings part splits the Findings share with the others;
 * a theme part splits the Themes share with the other theme parts; null for
 * an Opening or a custom part.
 */
export function templateShares(
  template: ResearchTemplate,
  chapterSlot: string,
  parts: readonly { id: string; slot: string }[],
): { id: string; slot: string; templateShare: number | null }[] {
  const entries = TEMPLATE_PARTS[template][chapterSlot] ?? [];
  const share = (slot: string) => entries.find((entry) => entry.slot === slot)?.wordShare ?? null;
  const isFindings = (slot: string) => slot === findings.slot || /^findings-\d+$/.test(slot);
  const isTheme = (slot: string) => slot.startsWith(THEME_PREFIX);
  const findingsCount = parts.filter((part) => isFindings(part.slot)).length;
  const themeCount = parts.filter((part) => isTheme(part.slot)).length;

  return parts.map((part) => {
    const own = share(part.slot);
    const templateShare =
      own !== null
        ? own / (isFindings(part.slot) ? findingsCount : 1)
        : isFindings(part.slot) && share(findings.slot) !== null
          ? share(findings.slot)! / findingsCount
          : isTheme(part.slot) && share(THEMES_SLOT) !== null
            ? share(THEMES_SLOT)! / themeCount
            : null;

    return { id: part.id, slot: part.slot, templateShare };
  });
}

/** A short, stable hash for a theme name with no Latin letters or digits. */
function nameHash(name: string): string {
  let hash = 0x811c9dc5;
  for (const char of name) {
    hash = Math.imul(hash ^ char.codePointAt(0)!, 0x01000193) >>> 0;
  }
  return hash.toString(36);
}

/** One part per Synthesis theme: slot "theme-" + its kebab-cased name, deduped. */
export function themeParts(themeNames: readonly string[]): { slot: string; title: string }[] {
  const seen = new Set<string>();

  return themeNames.flatMap((name) => {
    const title = name.trim().replace(/\s+/g, " ");

    if (!title) {
      return [];
    }

    const kebab = title
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+/, "")
      .slice(0, THEME_SLUG_MAX)
      .replace(/-+$/, "");
    const slot = THEME_PREFIX + (kebab || nameHash(title));

    if (seen.has(slot)) {
      return [];
    }

    seen.add(slot);
    return [{ slot, title }];
  });
}

/** Theme parts the chapter does not have yet, matched by slot so a renamed part still counts. */
export function missingThemeParts(
  themeNames: readonly string[],
  existingParts: readonly { slot: string }[],
): { slot: string; title: string }[] {
  const present = new Set(existingParts.map((part) => part.slot));

  return themeParts(themeNames).filter((part) => !present.has(part.slot));
}

/**
 * Findings parts for specific questions that have none yet, matched by title;
 * new slots continue after the highest "findings-<n>" in the chapter.
 */
export function missingFindingsParts(
  subQuestions: readonly string[],
  existingParts: readonly { slot: string; title: string }[],
): { slot: string; title: string }[] {
  const titles = new Set(existingParts.map((part) => part.title));
  let next =
    Math.max(0, ...existingParts.map((part) => Number(/^findings-(\d+)$/.exec(part.slot)?.[1] ?? 0))) + 1;

  return subQuestions
    .map((question) => question.trim())
    .filter(Boolean)
    .map(findingsTitle)
    .filter((title, index, all) => !titles.has(title) && all.indexOf(title) === index)
    .map((title) => ({ slot: `findings-${next++}`, title }));
}
