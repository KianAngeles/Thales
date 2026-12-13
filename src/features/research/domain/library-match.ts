import { MIN_TOPIC_TERM_LENGTH, TOPIC_STOP_WORDS } from "./topic-terms";
import { readUploadedDoi } from "./uploaded-doi";

export type LibraryCandidate = { id: string; title: string; createdAt: Date; opening: string };

const REFERENCES_LINE = /^[ \t]*(?:references|bibliography)\b/im;
const ABSTRACT_LINE = /^[ \t]*abstract\b/im;
const KEYWORDS_LINE = /^[ \t]*keywords?[ \t]*:/im;
const JOURNAL_SIGNAL = /\b(?:vol\.|journal of|pp\.|issue)/i;

/** A paper, not lecture slides: one clean DOI, or two independent signals. */
export function looksLikePaper(opening: string): boolean {
  if (readUploadedDoi(opening)) return true;
  const referencesAt = opening.search(REFERENCES_LINE);
  // A reference list is full of "Journal of", "pp." and "Vol.", so only
  // count that signal before it begins.
  const beforeReferences = referencesAt === -1 ? opening : opening.slice(0, referencesAt);
  const signals = [
    ABSTRACT_LINE.test(opening),
    JOURNAL_SIGNAL.test(beforeReferences),
    KEYWORDS_LINE.test(opening),
    referencesAt !== -1,
  ];
  return signals.filter(Boolean).length >= 2;
}

function topicWords(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length >= MIN_TOPIC_TERM_LENGTH && !TOPIC_STOP_WORDS.has(word));
}

export function matchLibrary(
  query: string,
  candidates: readonly LibraryCandidate[],
  limit: number,
): { documentId: string; title: string; score: number }[] {
  const words = [...new Set(topicWords(query))];
  if (words.length === 0) return [];
  const needed = Math.max(2, Math.ceil(words.length / 2));

  const hits: { documentId: string; title: string; score: number; createdAt: Date }[] = [];
  for (const candidate of candidates) {
    if (!looksLikePaper(candidate.opening)) continue;
    const inTitle = new Set(topicWords(candidate.title));
    const inOpening = new Set(topicWords(candidate.opening));
    let present = 0;
    let score = 0;
    for (const word of words) {
      const title = inTitle.has(word);
      const opening = inOpening.has(word);
      if (title || opening) present += 1;
      score += (title ? 2 : 0) + (opening ? 1 : 0);
    }
    if (present >= needed) hits.push({ documentId: candidate.id, title: candidate.title, score, createdAt: candidate.createdAt });
  }

  return hits
    .sort((a, b) => b.score - a.score || b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, Math.max(0, limit))
    .map(({ documentId, title, score }) => ({ documentId, title, score }));
}
