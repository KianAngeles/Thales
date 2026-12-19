import {
  CONCENTRATION_RATIO,
  MIN_ROWS_FOR_CONCENTRATION,
} from "./coverage";
import { MIN_TOPIC_TERM_LENGTH, TOPIC_STOP_WORDS } from "./topic-terms";

// Which papers' notes go to the model with a chat question.
//
// **Pure and free**: keyword arithmetic over the cards, no model call. When in
// doubt it sends everything, which is what the chat did before this existed, so
// a wrong guess here costs credits rather than answers.

export type SelectableSource = {
  id: string;
  title: string;
  firstAuthorFamily: string | null;
  year: number | null;
  objective: string;
  findings: string[];
  relevance: string;
};

export type ChatSourceSelection = {
  ids: string[];
  mode: "all" | "subset";
  /** `request-size`: papers were left out because no provider could take them all. */
  reason: "small-project" | "whole-project" | "named-many" | "no-match" | "subset" | "request-size";
};

/** The most papers sent for a question that is not about the whole project. */
export const CHAT_SOURCE_CAP = 5;

/** Fewer topic matches than this is a guess, not a selection. */
const MIN_TOPIC_MATCHES = 2;

/** A topic word needs at least this score to count a paper as a match. */
const MIN_TOPIC_SCORE = 2;

/** Consecutive title words that name a paper. */
const TITLE_PHRASE_WORDS = 3;

/** The chat's suggestion chips, shown on the ask-mode composer. */
export const RESEARCH_ASK_SUGGESTIONS: readonly string[] = [
  "Which of my sources disagree?",
  "What does the strongest study find?",
  "Summarise what my sources say",
];

const ORDINALS = "first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth";

/**
 * Words that are the chat's grammar rather than its subject: "explain the
 * second paper's findings" has no topic. Added to the shared stop words, which
 * were written for sub-questions.
 */
const CHAT_STOP_WORDS: ReadonlySet<string> = new Set([
  ...ORDINALS.split("|"),
  "explain",
  "paper",
  "papers",
  "study",
  "studies",
  "source",
  "sources",
  "article",
  "articles",
  "finding",
  "findings",
  "result",
  "results",
  "tell",
  "more",
]);

const WHOLE_PROJECT_PATTERNS: readonly RegExp[] = [
  /\b(my|our) (sources|papers|studies|articles|references|literature)\b/,
  /\b(these|the|all)( of)?( my| the)? (sources|papers|studies|articles)\b/,
  /\b(every|each) (paper|source|study|article)\b/,
  /\bacross (the|my|all)\b/,
  /\bcompar(e|es|ing|ison|isons)\b/,
  /\b(dis)?agree(s|d|ment|ments)?\b/,
  /\bcontradict\w*/,
  /\b(strongest|weakest|overall)\b/,
  /\bgaps?\b/,
  /\bsummar(i[sz]e|y) (of )?(what )?(my|the|all)\b/,
];

const FOLLOW_UP_PATTERNS: readonly RegExp[] = [
  /\b(it|its|they|them|those|why)\b/,
  /\b(that|this) (one|study|paper|source|article)\b/,
  new RegExp(`\\b(${ORDINALS}|last|previous|other)( one| paper| study| source)\\b`),
  new RegExp(`\\bthe (${ORDINALS}|last|previous|other)\\b`),
  /\bmore (about|on)\b/,
];

function normalise(question: string): string {
  return question.toLowerCase().replace(/\s+/g, " ").trim();
}

export function isWholeProjectQuestion(question: string): boolean {
  const text = normalise(question);

  if (RESEARCH_ASK_SUGGESTIONS.some((chip) => normalise(chip) === text)) {
    return true;
  }

  return WHOLE_PROJECT_PATTERNS.some((pattern) => pattern.test(text));
}

export function hasFollowUpCue(question: string): boolean {
  const text = normalise(question);

  return FOLLOW_UP_PATTERNS.some((pattern) => pattern.test(text));
}

function words(text: string): string[] {
  return text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Whole-word, case-insensitive: "Lee" is in "Lee 2019" and not in "sleep". */
function mentionsFamily(question: string, family: string | null): boolean {
  const name = family?.trim().toLowerCase();

  if (!name) return false;

  return new RegExp(`(?<![a-z0-9])${escapeRegExp(name)}(?![a-z0-9])`).test(question.toLowerCase());
}

function isTopicWord(word: string): boolean {
  return word.length >= MIN_TOPIC_TERM_LENGTH && !TOPIC_STOP_WORDS.has(word) && !CHAT_STOP_WORDS.has(word);
}

/** A phrase names a paper only with at least this many topic words: "the effect of" names nothing. */
const MIN_PHRASE_TOPIC_WORDS = 2;

function phrases(text: string): Set<string> {
  const list = words(text);
  const found = new Set<string>();

  for (let start = 0; start + TITLE_PHRASE_WORDS <= list.length; start += 1) {
    const phrase = list.slice(start, start + TITLE_PHRASE_WORDS);

    if (phrase.filter(isTopicWord).length >= MIN_PHRASE_TOPIC_WORDS) found.add(phrase.join(" "));
  }

  return found;
}

/** Sources the question names: by first author's family name or a title phrase only they have. */
function namedSources(question: string, sources: readonly SelectableSource[]): SelectableSource[] {
  const asked = phrases(question);
  const titlePhrases = sources.map((source) => phrases(source.title));

  return sources.filter((source, index) => {
    if (mentionsFamily(question, source.firstAuthorFamily)) return true;

    return [...titlePhrases[index]].some(
      (phrase) =>
        asked.has(phrase) &&
        !titlePhrases.some((other, otherIndex) => otherIndex !== index && other.has(phrase)),
    );
  });
}

function bodyText(source: SelectableSource): string {
  return [source.objective, source.findings.join(" "), source.relevance].join(" ").toLowerCase();
}

/**
 * The question's terms that could tell one paper from another; coverage.ts's
 * rule, so a word every paper shares (the project's own subject) is dropped.
 */
function distinctiveTerms(
  question: string,
  named: readonly SelectableSource[],
  sources: readonly SelectableSource[],
): string[] {
  const familyNames = new Set(
    named.flatMap((source) => words(source.firstAuthorFamily ?? "")),
  );
  const terms = [...new Set(words(question))].filter(
    (word) => isTopicWord(word) && !familyNames.has(word),
  );

  if (sources.length < MIN_ROWS_FOR_CONCENTRATION) return terms;

  const texts = sources.map((source) => `${source.title.toLowerCase()} ${bodyText(source)}`);

  return terms.filter(
    (term) => texts.filter((text) => text.includes(term)).length / sources.length < CONCENTRATION_RATIO,
  );
}

function topicScore(source: SelectableSource, terms: readonly string[]): number {
  const title = source.title.toLowerCase();
  const body = bodyText(source);

  return terms.reduce((total, term) => {
    if (title.includes(term)) return total + 2;
    if (body.includes(term)) return total + 1;

    return total;
  }, 0);
}

/**
 * The papers in the order they are worth keeping when not all of them fit one
 * request: those the question names, then the rest by the same topic score the
 * selection uses, ties in project order.
 */
export function rankChatSources(input: {
  question: string;
  sources: readonly SelectableSource[];
}): { named: string[]; others: string[] } {
  const { question, sources } = input;
  const named = namedSources(question, sources);
  const terms = distinctiveTerms(question, named, sources);
  const others = sources
    .filter((source) => !named.includes(source))
    .map((source) => ({ id: source.id, score: topicScore(source, terms) }))
    // A stable sort, so equal scores stay in project order.
    .sort((a, b) => b.score - a.score);

  return { named: named.map(({ id }) => id), others: others.map(({ id }) => id) };
}

/** `recentCitedIds` is most-recent first; ids that are not in `sources` are ignored. */
export function selectChatSources(input: {
  question: string;
  recentCitedIds: readonly string[];
  sources: readonly SelectableSource[];
}): ChatSourceSelection {
  const { question, recentCitedIds, sources } = input;
  const all = (reason: "small-project" | "whole-project" | "named-many" | "no-match"): ChatSourceSelection => ({
    ids: sources.map((source) => source.id),
    mode: "all",
    reason,
  });

  if (sources.length <= CHAT_SOURCE_CAP) return all("small-project");
  if (isWholeProjectQuestion(question)) return all("whole-project");

  const named = namedSources(question, sources);

  if (named.length > CHAT_SOURCE_CAP) return all("named-many");

  const terms = distinctiveTerms(question, named, sources);
  const known = new Set(sources.map((source) => source.id));
  const followUps =
    hasFollowUpCue(question) || (named.length === 0 && terms.length === 0)
      ? [...new Set(recentCitedIds)].filter((id) => known.has(id))
      : [];

  const chosen = new Set(named.map((source) => source.id));

  for (const id of followUps) chosen.add(id);

  const matches = sources
    .map((source, index) => ({ source, index, score: topicScore(source, terms) }))
    .filter(({ source, score }) => score >= MIN_TOPIC_SCORE && !chosen.has(source.id))
    .sort((a, b) => b.score - a.score || a.index - b.index);

  if (named.length === 0 && followUps.length === 0 && matches.length < MIN_TOPIC_MATCHES) {
    return all("no-match");
  }

  const ids = [...chosen];

  for (const { source } of matches) {
    if (ids.length >= CHAT_SOURCE_CAP) break;
    ids.push(source.id);
  }

  return { ids: ids.slice(0, Math.max(CHAT_SOURCE_CAP, named.length)), mode: "subset", reason: "subset" };
}
