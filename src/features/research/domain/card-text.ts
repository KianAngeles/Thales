// How much of a paper a source card is built from, when not all of it fits.
//
// Groq's free tier refuses any single request over 8,000 tokens, and an
// ordinary ten-page article's extraction is past that on its own. Sending the
// whole extraction regardless meant every card on the free path failed. So a
// card is built from what fits — and when that is not the whole paper, the
// card says so (`ResearchSource.cardPartialRead`), in the same spirit as
// `cardDegradedGrounding` saying it came from extracted text.
//
// Two steps, in order of what they cost the reading:
//
// 1. **Drop the reference list.** It is often a fifth or more of a paper's
//    extraction, holds no findings, and is exactly where an author-year a card
//    must never repeat comes from. Losing it is not a partial read.
// 2. **Keep the beginning and the end.** The abstract, introduction and method
//    open a paper; the discussion, limitations and conclusion close it — which
//    between them are most of what a card records. The middle goes, with a
//    marker the model reads saying how much, and that *is* a partial read.
//
// Pure, so the budget arithmetic is tested without a provider.

/** Of the space kept, how much goes to the start. The rest is the end. */
const HEAD_SHARE = 0.6;

/**
 * A reference-list heading, alone on its line.
 *
 * Anchored to the whole line so "the references cited above" in running prose
 * never matches, and optionally numbered ("7. References") because many
 * papers number their sections.
 */
const REFERENCES_HEADING =
  /^[ \t]*(?:\d{1,2}\.?[ \t]+)?(?:references|reference list|bibliography|works cited|literature cited)[ \t]*:?[ \t]*$/gim;

export type FittedPaperText = {
  /** What goes in the prompt. */
  text: string;
  /** The extraction's length before anything was removed. */
  originalChars: number;
  /** Whether a trailing reference list was dropped. Not a partial read. */
  referencesRemoved: boolean;
  /** Characters of body text left out of the middle. Zero when none were. */
  omittedChars: number;
  /** The card will not have read the whole paper. */
  partialRead: boolean;
};

/**
 * The paper without its trailing reference list.
 *
 * Only a heading in the second half counts: an early "References" line is a
 * table of contents or a running header, and cutting there would discard the
 * paper to save its bibliography.
 */
export function stripReferenceList(text: string): {
  text: string;
  removed: boolean;
} {
  let cutAt = -1;

  for (const match of text.matchAll(REFERENCES_HEADING)) {
    if (match.index !== undefined && match.index >= text.length / 2) {
      cutAt = match.index;
    }
  }

  // The last heading wins: an appendix titled "References" after the real list
  // is rarer than a paper that says "References" in a late section header
  // before its actual list — and taking the later cut loses less.
  return cutAt === -1
    ? { text, removed: false }
    : { text: text.slice(0, cutAt).trimEnd(), removed: true };
}

export function omissionMarker(omittedChars: number): string {
  return `\n\n[… ${omittedChars.toLocaleString("en-US")} characters from the middle of this paper were not included here …]\n\n`;
}

/** Back off to whitespace so a cut does not split a word or a number. */
function cutAtWhitespace(text: string, at: number, direction: "back" | "forward") {
  if (at <= 0 || at >= text.length) {
    return Math.max(0, Math.min(text.length, at));
  }

  const window = 200;

  if (direction === "back") {
    const slice = text.slice(Math.max(0, at - window), at);
    const offset = slice.search(/\s\S*$/);

    return offset === -1 ? at : at - (slice.length - offset);
  }

  const slice = text.slice(at, at + window);
  const offset = slice.search(/\s/);

  return offset === -1 ? at : at + offset + 1;
}

/**
 * The paper, fitted to `maxChars`.
 *
 * Never longer than `maxChars`, marker included — the budget is a hard ceiling
 * someone else's API enforces, not a target.
 */
export function fitPaperText(extractedText: string, maxChars: number): FittedPaperText {
  const originalChars = extractedText.length;
  const stripped = stripReferenceList(extractedText);
  const body = stripped.text;

  if (body.length <= maxChars) {
    return {
      text: body,
      originalChars,
      referencesRemoved: stripped.removed,
      omittedChars: 0,
      partialRead: false,
    };
  }

  // The marker's own length depends on the number it prints, so size it for
  // the largest number it could print.
  const room = Math.max(0, maxChars - omissionMarker(body.length).length);
  const headEnd = cutAtWhitespace(body, Math.floor(room * HEAD_SHARE), "back");
  const tailStart = cutAtWhitespace(
    body,
    body.length - (room - headEnd),
    "forward",
  );

  const head = body.slice(0, headEnd).trimEnd();
  const tail = body.slice(tailStart).trimStart();
  const omittedChars = Math.max(0, tailStart - headEnd);

  return {
    text: `${head}${omissionMarker(omittedChars)}${tail}`,
    originalChars,
    referencesRemoved: stripped.removed,
    omittedChars,
    partialRead: true,
  };
}
