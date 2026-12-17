import { MIN_TOPIC_TERM_LENGTH, TOPIC_STOP_WORDS } from "./topic-terms";
import { readUploadedDoi } from "./uploaded-doi";

export type LibraryCandidate = { id: string; title: string; createdAt: Date; opening: string };

// The PDF extractor writes headings as markdown ("## Abstract", "**Keywords:**"),
// so a heading may carry leading # or emphasis markers.
const HEADING_LEAD = String.raw`^[ \t]*(?:#{1,6}[ \t]*)?(?:\*\*|__)?[ \t]*`;
// A references heading may be numbered ("5. References", "12) References",
// "V. REFERENCES") or worded as "Reference list". A roman numeral needs its "." or ")" so prose such as
// "Civil references..." is not read as one.
const SECTION_NUMBER = String.raw`(?:(?:\d+(?:\.\d+)*[.)]?|[ivxlc]+[.)])[ \t]+(?:\*\*|__)?[ \t]*)?`;
const REFERENCES_LINE = new RegExp(
  HEADING_LEAD + SECTION_NUMBER + String.raw`(?:references|reference[ \t]+list|bibliography|works[ \t]+cited|literature[ \t]+cited)\b`, "im",
);
const ABSTRACT_LINE = new RegExp(HEADING_LEAD + String.raw`abstract\b`, "im");
const KEYWORDS_LINE = new RegExp(HEADING_LEAD + String.raw`keywords?[ \t]*(?:\*\*|__)?[ \t]*:`, "im");
// "issue" alone is everyday slide wording: only a numbered one is a journal issue.
const JOURNAL_SIGNAL = /\b(?:vol\.|journal of\b|pp\.|issue\s*\d|no\.\s*\d)/i;

/** The single DOI printed before any References heading: a DOI only in the reference list describes another paper. */
export function readHeaderDoi(opening: string | null | undefined): string | null {
  const text = opening ?? "";
  const referencesAt = text.search(REFERENCES_LINE);
  return readUploadedDoi(referencesAt === -1 ? text : text.slice(0, referencesAt));
}

// "arXiv:2101.01234v2" or the older "arXiv:hep-th/9901001". Only the label form is read:
// a bare "2101.01234" in prose is as likely a measurement as an identifier.
const ARXIV_ID = String.raw`((?:\d{4}\.\d{4,5}|[a-z][a-z.-]+\/\d{7}))`;
const ARXIV_LABEL = new RegExp(String.raw`\barxiv:\s*` + ARXIV_ID + String.raw`(?:v\d+)?`, "gi");
// What arXiv prints in the margin of its own PDFs: the ID, a version and a bracketed subject class.
const ARXIV_STAMP = new RegExp(String.raw`\barxiv:\s*` + ARXIV_ID + String.raw`v\d+\s*\[[a-z][a-z.-]*\]`, "gi");
const ARXIV_WINDOW = 2400;

/**
 * The arXiv ID this document prints as its own: the margin stamp, with exactly
 * one distinct ID in the first 2,400 characters before any References heading.
 * Like the DOI rule, anything looser risks another paper's citation: a
 * first-page "extended version of arXiv:..." names a different paper.
 */
export function readOpeningArxivId(opening: string | null | undefined): string | null {
  const text = opening ?? "";
  const referencesAt = text.search(REFERENCES_LINE);
  const window = (referencesAt === -1 ? text : text.slice(0, referencesAt)).slice(0, ARXIV_WINDOW);
  const ids = new Set([...window.matchAll(ARXIV_LABEL)].map((match) => match[1]!.toLowerCase()));
  if (ids.size !== 1) return null;
  const stamped = [...window.matchAll(ARXIV_STAMP)].some((match) => match[1]!.toLowerCase() === [...ids][0]);
  return stamped ? [...ids][0]! : null;
}

/** A paper, not lecture slides: one clean DOI in its header, or two independent signals. */
export function looksLikePaper(opening: string): boolean {
  const referencesAt = opening.search(REFERENCES_LINE);
  // A reference list is full of DOIs, "Journal of", "pp." and "Vol.", so none
  // of those count once it begins.
  const beforeReferences = referencesAt === -1 ? opening : opening.slice(0, referencesAt);
  if (readHeaderDoi(opening)) return true;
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
