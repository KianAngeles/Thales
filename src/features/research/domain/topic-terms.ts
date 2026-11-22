export const MIN_TOPIC_TERM_LENGTH = 5;

/**
 * Words long enough to survive the length filter but carrying no subject
 * matter. A sub-question is not "covered" because a card said "these".
 *
 * The verbs are here for the same reason as the pronouns. Almost every
 * sub-question is scaffolded "does X relate to Y", "does X differ by Z" — the
 * verb is the question's grammar, not its topic, and leaving it in let a
 * sub-question hang its entire coverage check on the word "relate".
 */
export const TOPIC_STOP_WORDS: ReadonlySet<string> = new Set([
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
