import type { MatrixRow } from "@/src/features/research/domain/matrix";
import type { SubQuestion } from "@/src/features/research/domain/project-fields";
import type { ThemeMap } from "@/src/features/research/domain/synthesis";

// Coverage warnings: what is lopsided about this collection of sources.
//
// **Zero AI calls.** Every warning below is arithmetic over the matrix rows,
// which are themselves arithmetic over cached cards. That matters beyond cost:
// these are the observations an adviser makes in thirty seconds and a student
// cannot make about their own reading, and they should appear the instant a
// source is added rather than being rationed behind a generation.
//
// Observations, not a grade. Nothing here scores a literature review — it says
// "eleven of your twelve sources are surveys" and leaves the judgement where it
// belongs, the same posture `credibility.ts` takes for one source.

export type CoverageWarning = {
  id: string;
  title: string;
  detail: string;
  severity: "note" | "caution";
};

export type CoverageInput = {
  rows: MatrixRow[];
  /** The saved sub-questions, when R1 produced any. */
  subQuestions: SubQuestion[];
  /** Now, injected so the year-skew rule is testable. */
  now?: Date;
  /** The saved theme map, when a synthesis has run. */
  themeMap?: ThemeMap | null;
};

/** Below this a "concentration" is just a small pile, not a skew. */
const MIN_ROWS_FOR_CONCENTRATION = 4;

/** A collection this lopsided is worth remarking on. */
const CONCENTRATION_RATIO = 0.7;

/** Sources older than this are worth a second look, per `credibility.ts`. */
const DATED_AFTER_YEARS = 10;

function dominant(values: string[]): { value: string; count: number } | null {
  const counts = new Map<string, number>();

  for (const value of values) {
    const key = value.trim().toLowerCase();

    if (key) {
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }

  let best: { value: string; count: number } | null = null;

  for (const [value, count] of counts) {
    if (!best || count > best.count) {
      best = { value, count };
    }
  }

  return best;
}

/**
 * Words long enough to survive the length filter but carrying no subject
 * matter. A sub-question is not "covered" because a card said "these".
 *
 * The verbs are here for the same reason as the pronouns. Almost every
 * sub-question is scaffolded "does X relate to Y", "does X differ by Z" — the
 * verb is the question's grammar, not its topic, and leaving it in let a
 * sub-question hang its entire coverage check on the word "relate".
 */
const STOP_WORDS = new Set([
  "affect",
  "affects",
  "change",
  "changes",
  "compare",
  "differ",
  "differs",
  "relate",
  "relates",
  "about",
  "across",
  "after",
  "among",
  "based",
  "before",
  "being",
  "between",
  "could",
  "does",
  "during",
  "either",
  "from",
  "have",
  "having",
  "into",
  "might",
  "other",
  "should",
  "such",
  "than",
  "that",
  "their",
  "them",
  "there",
  "these",
  "they",
  "this",
  "those",
  "under",
  "what",
  "when",
  "where",
  "which",
  "while",
  "with",
  "within",
  "without",
  "would",
  "your",
]);

/** The text of one row a sub-question could be answered from. */
function rowText(row: MatrixRow): string {
  return [
    row.title,
    row.relevance,
    row.findings.join(" "),
    row.setting,
    row.sample,
  ]
    .join(" ")
    .toLowerCase();
}

/**
 * The terms in a sub-question that could tell its sources apart from the rest
 * of the collection.
 *
 * A term the whole collection shares is the *project's* subject, not this
 * sub-question's: on a review of screen time and attention, every card says
 * "screen" and every card says "outcomes", so matching one of them says
 * nothing about whether anything actually addresses parental mediation in
 * rural households. Counting those as support is what kept this warning
 * silent on precisely the collection it exists to describe.
 *
 * Only applied once there are enough rows for a ratio to mean anything —
 * `MIN_ROWS_FOR_CONCENTRATION`, the same threshold the skew rules use. Below
 * it, a term appearing in "all" the rows may be appearing in one of them.
 */
function distinctiveTerms(question: string, rows: MatrixRow[]): string[] {
  const terms = question
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 4 && !STOP_WORDS.has(word));

  if (rows.length < MIN_ROWS_FOR_CONCENTRATION) {
    return terms;
  }

  const texts = rows.map(rowText);

  return terms.filter((term) => {
    const hits = texts.filter((text) => text.includes(term)).length;

    return hits / rows.length < CONCENTRATION_RATIO;
  });
}

/**
 * Whether a sub-question has anything behind it.
 *
 * Word overlap rather than anything cleverer, and deliberately so: this is a
 * hint that a sub-question may be unsupported, not a claim that it is. A
 * false positive costs the student a glance; the alternative — an AI call to
 * decide — costs a generation for a question the matrix can already ask.
 *
 * Returns `rows.length` — "supported", say nothing — when no term can
 * discriminate. That is the direction this rule has to fail in: a student
 * reading a warning drops a sub-question, so an unfounded warning is worse
 * than no warning, which is the same reason the detail line says out loud
 * that this is a keyword check.
 */
function supportingRows(question: string, rows: MatrixRow[]): number {
  const terms = distinctiveTerms(question, rows);

  if (terms.length === 0) {
    return rows.length;
  }

  return rows.filter((row) => {
    const haystack = rowText(row);

    return terms.some((term) => haystack.includes(term));
  }).length;
}

// --- Near-identical text ----------------------------------------------------

/**
 * Below this many distinct words a match is two sources saying "sample was
 * small", which is agreement on nothing. Only a sentence long enough to carry a
 * claim is suspicious for being repeated.
 */
const MIN_WORDS_FOR_REPEAT = 6;

/**
 * Word-set overlap at or above which two sentences count as the same one.
 *
 * Exact matching would miss the common case, where filler differs by a word.
 * Set high on purpose: two papers that genuinely agree still word their
 * findings differently, and when unsure this rule says nothing — the same
 * failure direction as the sub-question rule.
 */
const REPEAT_SIMILARITY = 0.8;

function wordSet(text: string): Set<string> {
  return new Set(text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
}

/** Jaccard overlap of two word sets. */
function similarity(a: Set<string>, b: Set<string>): number {
  let shared = 0;

  for (const word of a) {
    if (b.has(word)) {
      shared += 1;
    }
  }

  return shared / (a.size + b.size - shared);
}

type Passage = { text: string; owner: string };

/**
 * Groups of near-identical passages that span more than one owner.
 *
 * Pairwise, so quadratic — fine for the few dozen findings a project's cards
 * hold. Groups join through any member: "A ≈ B" and "B ≈ C" put all three
 * together.
 */
function repeatedPassages(passages: Passage[]): Passage[][] {
  const candidates = passages
    .map((passage) => ({ passage, words: wordSet(passage.text) }))
    .filter(({ words }) => words.size >= MIN_WORDS_FOR_REPEAT);
  const parent = candidates.map((_, index) => index);

  function root(index: number): number {
    while (parent[index] !== index) {
      index = parent[index];
    }

    return index;
  }

  for (let i = 0; i < candidates.length; i += 1) {
    for (let j = i + 1; j < candidates.length; j += 1) {
      if (
        similarity(candidates[i].words, candidates[j].words) >=
        REPEAT_SIMILARITY
      ) {
        parent[root(j)] = root(i);
      }
    }
  }

  const groups = new Map<number, Passage[]>();

  candidates.forEach(({ passage }, index) => {
    const key = root(index);
    groups.set(key, [...(groups.get(key) ?? []), passage]);
  });

  return [...groups.values()].filter(
    (members) => new Set(members.map((member) => member.owner)).size > 1,
  );
}

function quoted(text: string): string {
  const trimmed = text.trim();

  return trimmed.length > 140 ? `${trimmed.slice(0, 139).trimEnd()}…` : trimmed;
}

/**
 * What is worth saying about this collection, or an empty list.
 *
 * Empty rather than reassuring, for `credibility.ts`'s reason: "no problems
 * found" would be a judgement dressed as an absence, from something that has
 * counted rows rather than read papers.
 */
export function buildCoverageWarnings(input: CoverageInput): CoverageWarning[] {
  const warnings: CoverageWarning[] = [];
  const currentYear = (input.now ?? new Date()).getFullYear();
  const included = input.rows.filter((row) => row.qualifies);
  const excluded = input.rows.filter((row) => !row.qualifies);

  // --- What is not in the analysis, and why --------------------------------

  if (excluded.length > 0) {
    warnings.push({
      id: "excluded",
      title: `${excluded.length} source${excluded.length === 1 ? "" : "s"} not in the analysis`,
      detail: excluded
        .map((row) => `${row.title} — ${row.excludedReason}`)
        .join(" · "),
      severity: "note",
    });
  }

  // The saved synthesis is checked before the early return below: it stays
  // on screen after every source behind it has been excluded, and its
  // repeated claims are no less repeated for that. Every claim is its own
  // owner, so any two near-identical claims count — in the same theme or
  // across themes.
  const repeatedClaims = repeatedPassages(
    (input.themeMap?.themes ?? [])
      .flatMap((theme) => theme.claims)
      .map((claim, index) => ({ text: claim.text, owner: `${index}` })),
  );

  if (repeatedClaims.length > 0) {
    const count = repeatedClaims.reduce(
      (total, members) => total + members.length,
      0,
    );

    warnings.push({
      id: "repeated-claims",
      title: `${count} claims in the synthesis are near-identical`,
      detail: `For example “${quoted(repeatedClaims[0][0].text)}”. Check whether the sources behind them genuinely agree or the cards repeat each other.`,
      severity: "caution",
    });
  }

  if (included.length === 0) {
    return warnings;
  }

  // --- Publication-year skew ----------------------------------------------

  const years = included
    .map((row) => row.year)
    .filter((year): year is number => year !== null);

  if (years.length > 0) {
    const dated = years.filter(
      (year) => currentYear - year > DATED_AFTER_YEARS,
    ).length;

    if (dated === years.length) {
      warnings.push({
        id: "all-dated",
        title: "Every source is more than a decade old",
        detail:
          "Fine for a foundational review, and worth being able to say why if the field has moved.",
        severity: "caution",
      });
    }

    const newest = Math.max(...years);
    const oldest = Math.min(...years);

    if (newest - oldest <= 2 && included.length >= MIN_ROWS_FOR_CONCENTRATION) {
      warnings.push({
        id: "narrow-window",
        title: `Every source is from ${oldest}–${newest}`,
        detail:
          "A narrow window can mean a live debate, or it can mean the search missed what came before it.",
        severity: "note",
      });
    }
  }

  if (years.length < included.length) {
    const missing = included.length - years.length;

    warnings.push({
      id: "missing-years",
      title: `${missing} source${missing === 1 ? " has" : "s have"} no publication year`,
      detail: "Most citation styles need one. Confirm the citation to fill it in.",
      severity: "caution",
    });
  }

  // --- Cards built under the old card rules -------------------------------
  //
  // #99. Those cards fill fields the paper says nothing about with sentences
  // true of the whole topic, which the rules below then count as substance.
  // Said once for the collection, because the per-card note is only seen by a
  // student who opens each source.

  const oldCards = included.filter((row) => row.oldCardRules).length;

  if (oldCards > 0) {
    warnings.push({
      id: "old-card-rules",
      title: `${oldCards} card${oldCards === 1 ? " was" : "s were"} built before cards could leave a field empty`,
      detail:
        "Where a paper is silent they may hold a sentence true of the whole topic, which reads here as the paper agreeing. Each card says so on its source page, where you can correct or regenerate it.",
      severity: "note",
    });
  }

  // --- Method and setting concentration ------------------------------------

  if (included.length >= MIN_ROWS_FOR_CONCENTRATION) {
    const design = dominant(included.map((row) => row.design));

    if (design && design.count / included.length >= CONCENTRATION_RATIO) {
      warnings.push({
        id: "single-method",
        title: `${design.count} of ${included.length} sources use the same design`,
        detail: `Mostly ${design.value}. A review drawn from one method inherits that method's blind spots, and a panel will ask about it.`,
        severity: "caution",
      });
    }

    const setting = dominant(included.map((row) => row.setting));

    if (setting && setting.count / included.length >= CONCENTRATION_RATIO) {
      warnings.push({
        id: "single-setting",
        title: `${setting.count} of ${included.length} sources share one setting`,
        detail: `Mostly ${setting.value}. Worth saying whether that is your scope or your search.`,
        severity: "caution",
      });
    }
  }

  // --- The same sentence under several sources -----------------------------
  //
  // "Nine papers found this" and "one sentence appears in nine cards" are
  // opposite situations, and a theme built on either renders identically
  // (#100). Worded as a prompt to check, not a verdict: genuine convergence is
  // a real finding, and the same paper added twice is as likely a cause as a
  // card padded with boilerplate (#99).

  const titles = new Map(included.map((row) => [row.sourceId, row.title]));
  const repeatedFindings = repeatedPassages(
    included.flatMap((row) =>
      row.findings.map((text) => ({ text, owner: row.sourceId })),
    ),
  );

  for (const [index, members] of repeatedFindings.entries()) {
    const sourceIds = [...new Set(members.map((member) => member.owner))];

    warnings.push({
      id: `repeated-finding-${index}`,
      title: `${sourceIds.length} sources carry a near-identical finding`,
      detail: `“${quoted(members[0].text)}” — in the cards for ${sourceIds
        .map((id) => titles.get(id) || "an untitled source")
        .join("; ")}. Check whether these papers genuinely agree or the cards repeat each other; a theme built on them reads as agreement either way.`,
      severity: "caution",
    });
  }

  // --- Sub-questions with nothing behind them ------------------------------

  for (const [index, subQuestion] of input.subQuestions.entries()) {
    if (!subQuestion.question.trim()) {
      continue;
    }

    if (supportingRows(subQuestion.question, included) === 0) {
      warnings.push({
        id: `unsupported-sub-question-${index}`,
        title: `Nothing obviously covers sub-question ${index + 1}`,
        detail: `“${subQuestion.question}” — no source mentions its terms. This is a keyword check, not a reading, so confirm it yourself before acting on it.`,
        severity: "caution",
      });
    }
  }

  return warnings;
}
