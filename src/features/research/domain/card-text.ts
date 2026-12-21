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
// 2. **Keep the parts that hold findings.** The paper is split at its headings
//    and filled by priority: abstract, results, the start of the method,
//    discussion, limitations, then the rest of the method, the start of the
//    introduction, then anything else, and the literature review last. What
//    does not fit is cut at a paragraph or left out, each with a marker the
//    model reads, and that *is* a partial read. When the headings cannot be
//    trusted (fewer than two recognised, no results or discussion among them,
//    or a section read that would hold less than half the budget) it falls
//    back to the **start and the end** instead: the middle goes, with a marker
//    saying how much. Document chat always uses that start-and-end cut.
//
// Pure, so the budget arithmetic is tested without a provider.

import {
  HEADING_LINE,
  classifyHeading,
  splitPaperSections,
  type PaperSection,
  type PaperSectionKind,
} from "./paper-sections";

export { classifyHeading, splitPaperSections };
export type { PaperSection, PaperSectionKind };

/** Of the space kept, how much goes to the start. The rest is the end. */
const HEAD_SHARE = 0.6;

/**
 * A reference-list heading, alone on its line.
 *
 * Anchored to the whole line so "the references cited above" in running prose
 * never matches, and optionally numbered ("7. References") because many
 * papers number their sections. The spaces after a colon are matched only if
 * there is one: two runs of spaces side by side take minutes to rule out on a
 * line that is mostly spaces.
 */
const REFERENCES_HEADING =
  /^[ \t]*(?:\d{1,2}\.?[ \t]+)?(?:references|reference list|bibliography|works cited|literature cited)[ \t]*(?::[ \t]*)?$/gim;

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
  /** Kinds of section the card was built from. Null: whole paper, or start-and-end cut. */
  readParts: PaperSectionKind[] | null;
  /** Kinds left out or cut short. Null when readParts is. */
  skippedParts: PaperSectionKind[] | null;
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
 * The paper's start and end, with the middle left out.
 *
 * Never longer than `maxChars`, marker included — the budget is a hard ceiling
 * someone else's API enforces, not a target. What document chat uses, and what
 * card reading falls back to.
 */
export function fitPaperEnds(extractedText: string, maxChars: number): FittedPaperText {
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
      readParts: null,
      skippedParts: null,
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
    readParts: null,
    skippedParts: null,
  };
}

/**
 * What gets the space first. The methods come twice: their start, which names
 * the sample and the design, before a long discussion can take all the room,
 * and the rest of them once the findings are in.
 */
const FILL_ORDER: (PaperSectionKind | "rest of methods")[] = [
  "abstract",
  "results",
  "methods",
  "discussion",
  "limitations",
  "rest of methods",
  "introduction",
  "other",
  "literature",
];

/** Only these may be shortened, to the start planned for them, without it counting as skipped. */
const SHORTENED_KINDS: PaperSectionKind[] = ["methods", "introduction"];
/** Front matter that is left out is reported only when it is this much. */
const MIN_FRONT_MATTER_SKIPPED = 500;

/** For all the methods sections together: a thesis or a set of experiments has several. */
const METHODS_CHARS = 1_500;
const INTRODUCTION_CHARS = 1_500;
/** The least of a section worth sending when it has to be cut mid-paragraph. */
const MIN_CUT_CHARS = 200;
const MARKER_SHARE = 0.25;
const OTHER_MARKER_SHARE = 0.1;
/** Below this share of the budget, the start and end read more of the paper. */
const MIN_FILL_SHARE = 0.5;

const PAGE_LINE = /^\[Page (\d+)\]$/;

/** "3", "- 3 -", "Page 3", "Page | 3", "3 of 12", "iv": a page number alone on its line. */
const PAGE_NUMBER = /^\W{0,5}(?:p(?:age|\.)[\s|]{0,5})?(?:\d{1,4}(?:\s?(?:of|\/)\s?\d{1,4})?|[ivxl]{1,7})\W{0,5}$/i;
/** "Table 1", "Figure 2. How stress rose". Not "Table 1 shows that stress rose". */
const CAPTION = /^(?:table|fig(?:ure|\.)?)\s?\d{1,3}(?:\.\d{1,3})?\s?(?:[.:].*)?$/i;
/** Longer than this, a line is text and not a header, footer or caption. */
const MAX_FURNITURE_CHARS = 200;
/** How many lines at the top and bottom of a page may be its header and footer. */
const EDGE_LINES = 3;

type LineTest = (line: string) => boolean;

/**
 * Tells the lines printed around a page's text from the text: page numbers,
 * and the headers and footers found at the edge of three or more pages with
 * at most their numbers changing.
 */
function pageFurniture(body: string): LineTest {
  const key = (line: string) => line.toLowerCase().replace(/[\d|#]+/g, " ").replace(/\s+/g, " ").trim();
  const pagesWith = new Map<string, number>();
  let page: string[] = [];
  const endPage = () => {
    const edges = page.length > 2 * EDGE_LINES ? [...page.slice(0, EDGE_LINES), ...page.slice(-EDGE_LINES)] : page;

    for (const k of new Set(edges.filter((line) => line.length <= MAX_FURNITURE_CHARS).map(key))) {
      pagesWith.set(k, (pagesWith.get(k) ?? 0) + 1);
    }

    page = [];
  };

  for (const line of body.split("\n")) {
    const t = line.trim();

    if (PAGE_LINE.test(t)) {
      endPage();
    } else if (t !== "") {
      page.push(t);
    }
  }

  endPage();

  return (line) => {
    if (line.length > MAX_FURNITURE_CHARS) {
      return false;
    }

    return PAGE_NUMBER.test(line) || (/[a-z]/i.test(line) && (pagesWith.get(key(line)) ?? 0) >= 3);
  };
}

type Part = {
  section: PaperSection;
  /** The section's text without trailing page markers. */
  clean: string;
  label: string;
  preface: boolean;
  /** More than a heading, page markers and running headers. */
  hasBody: boolean;
  /** The page marker in force where the section starts, as a line. */
  pagePrefix: string;
  /** A line that is not yet the section's text: furniture, or a caption. */
  isNoise: LineTest;
};

type Kept = {
  text: string;
  bodyChars: number;
  cut: boolean;
  /** It holds some of the section's own text, so the card may say it was read. */
  read: boolean;
  /** Cut below the start planned for it, because the space ran out. */
  squeezed: boolean;
};

/** Where the first line that is not a heading, page marker or noise starts; -1 if none. */
function firstBodyText(text: string, skipFirstLine: boolean, isNoise: LineTest) {
  let at = 0;

  for (const [i, line] of text.split("\n").entries()) {
    const t = line.trim();

    if (!(skipFirstLine && i === 0) && t !== "" && !PAGE_LINE.test(t) && !HEADING_LINE.test(t) && !isNoise(t)) {
      return at;
    }

    at += line.length + 1;
  }

  return -1;
}

function hasBodyText(text: string, skipFirstLine: boolean, isNoise: LineTest) {
  return firstBodyText(text, skipFirstLine, isNoise) !== -1;
}

function withoutTrailingPageMarkers(text: string) {
  const lines = text.trim().split("\n");
  let end = lines.length;

  while (end > 0 && (lines[end - 1].trim() === "" || PAGE_LINE.test(lines[end - 1].trimEnd()))) {
    end--;
  }

  return lines.slice(0, end).join("\n").trimEnd();
}

function toParts(body: string, sections: PaperSection[]): Part[] {
  const pages = [...body.matchAll(/^\[Page (\d+)\]$/gm)].map((m) => ({
    at: m.index,
    line: m[0],
  }));
  const isFurniture = pageFurniture(body);
  const isNoise: LineTest = (line) =>
    isFurniture(line) || (line.length <= MAX_FURNITURE_CHARS && CAPTION.test(line));

  return sections.map((section, i) => {
    const clean = withoutTrailingPageMarkers(body.slice(section.start, section.end));
    const preface = i === 0 && section.heading === "";
    const page = pages.filter((p) => p.at < section.start).at(-1);

    return {
      section,
      clean,
      label: preface ? "Start of the paper" : section.heading,
      preface,
      hasBody: hasBodyText(clean, !preface, isFurniture),
      pagePrefix: page && !PAGE_LINE.test(clean.split("\n", 1)[0].trim()) ? `${page.line}\n\n` : "",
      isNoise,
    };
  });
}

/** The last paragraph boundary within `cap` that leaves some real text before it. */
function lastParagraphBoundary(text: string, cap: number, bodyFrom: number) {
  let found = -1;

  for (const match of text.matchAll(/\n{2,}/g)) {
    if (bodyFrom === -1 || match.index > cap) {
      break;
    }

    if (match.index > bodyFrom) {
      found = match.index;
    }
  }

  return found;
}

/**
 * `text` cut to at most `cap` characters: at a paragraph boundary, or, where
 * `midParagraph` allows, at whitespace when the boundary would keep less than
 * half of what fits (a caption line before one long block).
 */
function shorten(
  text: string,
  cap: number,
  { skipFirstLine, midParagraph, isNoise }: { skipFirstLine: boolean; midParagraph: boolean; isNoise: LineTest },
) {
  if (text.length <= cap) {
    return text;
  }

  const bodyFrom = firstBodyText(text, skipFirstLine, isNoise);
  const boundary = lastParagraphBoundary(text, cap, bodyFrom);

  if (boundary !== -1 && !(midParagraph && boundary < cap / 2)) {
    return withoutTrailingPageMarkers(text.slice(0, boundary));
  }

  const at = midParagraph ? cutAtWhitespace(text, cap, "back") : 0;

  if (at >= MIN_CUT_CHARS && at > bodyFrom) {
    return withoutTrailingPageMarkers(text.slice(0, at));
  }

  return boundary === -1 ? null : withoutTrailingPageMarkers(text.slice(0, boundary));
}

/** The heading and the first real paragraph under it, at most `chars` long. */
function openingOf(part: Part, chars: number) {
  const firstLine = part.clean.split("\n", 1)[0];
  const rest = part.clean.slice(firstLine.length).trim();
  const paragraph = rest.split(/\n{2,}/).find((p) => hasBodyText(p, false, part.isNoise));

  if (paragraph === undefined) {
    return { text: part.clean, cut: false };
  }

  const kept =
    paragraph.length > chars
      ? (shorten(paragraph, chars, { skipFirstLine: false, midParagraph: true, isNoise: part.isNoise }) ??
        paragraph.slice(0, chars))
      : paragraph;
  // A page break between the heading and the paragraph goes with the paragraph.
  const page = [...rest.slice(0, rest.indexOf(paragraph)).matchAll(/^\[Page \d+\]$/gm)].at(-1);
  const text = `${firstLine}\n\n${page ? `${page[0]}\n\n` : ""}${kept}`;

  return { text, cut: part.clean.slice(part.clean.indexOf(paragraph) + kept.length).trim() !== "" };
}

/**
 * One section as it goes in the prompt, or null if no useful part of it fits.
 * `methodsChars` is what is left of the methods' first pass, if this is it.
 */
function render(part: Part, room: number, methodsChars = Infinity): Kept | null {
  const { kind } = part.section;
  const { isNoise } = part;
  let target = part.clean;
  let targetCut = false;

  if (kind === "methods" && target.length > methodsChars) {
    const start =
      shorten(target, methodsChars, { skipFirstLine: true, midParagraph: true, isNoise }) ??
      (methodsChars === METHODS_CHARS ? target.slice(0, METHODS_CHARS) : null);

    if (start === null) {
      return null;
    }

    target = start;
    targetCut = true;
  } else if (kind === "introduction") {
    ({ text: target, cut: targetCut } = openingOf(part, INTRODUCTION_CHARS));
  }

  const isRead = (sent: string) => hasBodyText(sent, !part.preface, isNoise);
  const rest = `\n\n[… rest of ${part.label} not included …]`;
  const whole = `${part.pagePrefix}${target}${targetCut ? rest : ""}`;

  if (whole.length <= room) {
    return { text: whole, bodyChars: target.length, cut: targetCut, read: isRead(target), squeezed: false };
  }

  const cap = room - part.pagePrefix.length - rest.length;
  const midParagraph = kind !== "other" && kind !== "literature";
  const cut = cap > 0 ? shorten(target, cap, { skipFirstLine: !part.preface, midParagraph, isNoise }) : null;

  if (cut === null) {
    return null;
  }

  return {
    text: `${part.pagePrefix}${cut}${rest}`,
    bodyChars: cut.length,
    cut: true,
    read: isRead(cut),
    squeezed: kind !== "methods" || methodsChars !== Infinity,
  };
}

const leftOut = (part: Part) => `[${part.label} not included]`;

/**
 * The paper read by section, or null when its headings cannot be trusted or
 * the result would hold less than half the budget.
 */
function fitBySection(body: string, maxChars: number, base: FittedPaperText) {
  const parts = toParts(body, splitPaperSections(body)).filter((part) => part.hasBody);
  const recognised = parts.filter((part) => part.section.kind !== "other");

  if (
    recognised.length < 2 ||
    !recognised.some((p) => p.section.kind === "results" || p.section.kind === "discussion")
  ) {
    return null;
  }

  // Reserve a line for each section that may be left out, recognised ones
  // first, so the budget stays a ceiling with the markers in it.
  const markers = new Set<Part>();
  let spent = 0;

  for (const [group, share] of [
    [recognised, MARKER_SHARE],
    [parts.filter((p) => p.section.kind === "other"), OTHER_MARKER_SHARE],
  ] as const) {
    let groupSpent = 0;

    for (const part of group) {
      const cost = leftOut(part).length + 2;

      if (groupSpent + cost > maxChars * share) {
        break;
      }

      markers.add(part);
      groupSpent += cost;
      spent += cost;
    }
  }

  const kept = new Map<Part, Kept>();

  let methodsLeft = METHODS_CHARS;

  for (const step of FILL_ORDER) {
    const kind = step === "rest of methods" ? "methods" : step;

    for (const part of parts.filter((p) => p.section.kind === kind)) {
      // What the section holds already, its start or the line that says it was
      // left out, makes way for what replaces it.
      const before = kept.get(part);
      const held = before?.text.length ?? (markers.has(part) ? leftOut(part).length : -2);
      const piece = render(part, maxChars - spent + held, step === "methods" ? methodsLeft : undefined);

      if (piece && piece.bodyChars > (before?.bodyChars ?? -1)) {
        kept.set(part, piece);
        spent += piece.text.length - held;

        if (step === "methods") {
          methodsLeft -= piece.bodyChars;
        }
      }
    }
  }

  const text = parts
    .flatMap((part) => kept.get(part)?.text ?? (markers.has(part) ? [leftOut(part)] : []))
    .join("\n\n");

  const unique = (kinds: PaperSectionKind[]) => [...new Set(kinds)];
  // Everything before the first recognised heading is the title page and the
  // like. It is never "read", and its loss is reported only when it is sizeable.
  const front = new Set(parts.slice(0, parts.findIndex((p) => p.section.kind !== "other")));
  const readParts = unique(parts.filter((p) => kept.get(p)?.read && !front.has(p)).map((p) => p.section.kind));

  if (readParts.length === 0 || text.length > maxChars || text.length < maxChars * MIN_FILL_SHARE) {
    return null;
  }

  const frontLost = [...front].reduce((sum, p) => sum + p.clean.length - (kept.get(p)?.bodyChars ?? 0), 0);

  return {
    ...base,
    text,
    omittedChars: Math.max(
      0,
      body.length - [...kept.values()].reduce((sum, k) => sum + k.bodyChars, 0),
    ),
    partialRead: true,
    readParts,
    skippedParts: unique(
      parts
        .filter((p) => {
          const piece = kept.get(p);

          if (front.has(p)) {
            return frontLost >= MIN_FRONT_MATTER_SKIPPED && (!piece || piece.cut);
          }

          return !piece || (piece.cut && !(piece.read && !piece.squeezed && SHORTENED_KINDS.includes(p.section.kind)));
        })
        .map((p) => p.section.kind),
    ),
  };
}

/**
 * The paper, fitted to `maxChars` by section where it can be, else by its
 * start and end. Never longer than `maxChars`, markers included.
 */
export function fitPaperText(extractedText: string, maxChars: number): FittedPaperText {
  const ends = fitPaperEnds(extractedText, maxChars);

  if (!ends.partialRead) {
    return ends;
  }

  return fitBySection(stripReferenceList(extractedText).text, maxChars, ends) ?? ends;
}
