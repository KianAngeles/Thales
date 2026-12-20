// Splitting a paper's extracted text into sections, and saying what each is.
//
// Extracted text is rough: nearly every heading is `###` whatever its depth,
// a university's name repeats as a heading on every page, and a thesis chapter
// is a `CHAPTER IV` line with its title on the next. So the rules here lean on
// the heading's words and numbers, not its markdown level. A heading they do
// not recognise stays inside the section above it when it reads as one of its
// subheadings (deeper, a number inside the section's own, a caption after the
// findings, a table header under a heading with no text yet) and otherwise
// starts a section of its own.
//
// Pure, so it is tested without a provider.

export type PaperSectionKind =
  | "abstract"
  | "results"
  | "discussion"
  | "limitations"
  | "methods"
  | "introduction"
  | "literature"
  | "other";

export type PaperSection = {
  /** The heading as printed, without its `#`s. Empty for text before the first. */
  heading: string;
  kind: PaperSectionKind;
  /** Offsets into the body. Sections tile it: each end is the next start. */
  start: number;
  end: number;
};

const PHRASES: Record<Exclude<PaperSectionKind, "other">, string[]> = {
  abstract: ["abstract"],
  results: [
    "results",
    "findings",
    "results and discussion",
    "analysis and results",
    "presentation and interpretation of data",
    "analysis and interpretation of data",
  ],
  discussion: [
    "discussion",
    "conclusion",
    "conclusions",
    "summary of findings",
    "conclusions and recommendations",
    "implications",
  ],
  limitations: ["limitations"],
  methods: ["method", "methods", "methodology", "materials and methods", "research design"],
  introduction: ["introduction", "background"],
  literature: [
    "literature review",
    "review of related literature",
    "related work",
    "theoretical framework",
    "conceptual framework",
  ],
};

// When a heading names several things, the one that matters most to a card wins.
const KIND_ORDER = [
  "results",
  "discussion",
  "limitations",
  "methods",
  "abstract",
  "introduction",
  "literature",
] as const;

const BACK_MATTER =
  /^(?:acknowledg(?:e)?ments?|appendix|appendices|references|bibliography|funding|declarations?|conflicts? of interest|author contributions|data availability|curriculum vitae)\b/;

/** Unnumbered headings a structured abstract is made of. */
const ABSTRACT_PARTS =
  /^(?:background|introduction|objectives?|aims?|purpose|design|setting|participants|methods?|results|findings|conclusions?|discussion|implications|limitations|keywords?)$/;

// Roman numerals up to 39. Stricter than [ivxlc]+, which would take "civic"
// and make "C." and "L." sections instead of lettered subsections.
const ROMAN = "(?=[ivx])x{0,3}(?:ix|iv|v?i{0,3})";
const NUMBER_PREFIX = /^(\d+(?:\.\d+)*)\.?\s/;
const ROMAN_PREFIX = new RegExp(`^(${ROMAN})\\.\\s`, "i");
const LETTER_PREFIX = /^[A-Z]\.\s/;
// "Chapter 4", "CHAPTER IV - RESULTS", "Chapter 5: Discussion", "Chapter 4. Results".
const CHAPTER_LINE = new RegExp(
  `^(chapter\\s+(${ROMAN}|\\d+))\\b(?:\\s*[-\\u2013\\u2014:.]\\s*|\\s+|$)(.*)$`,
  "i",
);
const PAGE_MARKER = /^\[Page \d+\]$/;

function normalise(heading: string) {
  return heading
    .replace(/^\s*#{1,6}\s*/, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[:.\s]+$/, "")
    .replace(new RegExp(`^(?:\\d+(?:\\.\\d+)*\\.?|${ROMAN}\\.)\\s+`), "")
    .replace(/\s+/g, " ")
    .replace(/ of the (?:study|research)$/, "")
    .trim();
}

function kindOfPhrase(phrase: string) {
  return KIND_ORDER.find((kind) => PHRASES[kind].includes(phrase)) ?? null;
}

/** "Chapter 4 Results" as its parts, or null if it is not a chapter line. */
function splitChapterLine(text: string) {
  const match = CHAPTER_LINE.exec(text.trim());

  return match ? { line: match[1], number: match[2].toLowerCase(), rest: match[3].trim() } : null;
}

export function classifyHeading(heading: string, seenIntroduction: boolean): PaperSectionKind {
  const text = normalise(heading);

  // A summary opens a paper as its abstract; late in it, it is only a heading.
  if (text === "summary") {
    return seenIntroduction ? "other" : "abstract";
  }

  const chapter = splitChapterLine(text);

  if (chapter) {
    // "Chapter 4 Results" is what its title says. With no title, or one that
    // says nothing, only chapter four is the results.
    const titled = chapter.rest ? classifyHeading(chapter.rest, seenIntroduction) : "other";

    return titled !== "other" ? titled : /^(?:iv|4)$/.test(chapter.number) ? "results" : "other";
  }

  const whole = kindOfPhrase(text);

  if (whole) {
    return whole;
  }

  // A long phrase inside a longer title: "Presentation, Analysis and
  // Interpretation of Data". Short words alone never match this way, or
  // "Effect of teaching methods" would be a method section.
  const spaced = ` ${text.replace(/,/g, "")} `;

  for (const kind of KIND_ORDER) {
    if (PHRASES[kind].some((p) => p.split(" ").length >= 3 && spaced.includes(` ${p} `))) {
      return kind;
    }
  }

  const parts = text.split(/,|\band\b|\/|:/).map((part) => part.trim());

  for (const kind of KIND_ORDER) {
    if (parts.some((part) => kindOfPhrase(part) === kind)) {
      return kind;
    }
  }

  return "other";
}

type SectionNumber = { style: "arabic" | "roman" | "letter"; parts: number[] };

function romanValue(roman: string) {
  const values: Record<string, number> = { i: 1, v: 5, x: 10 };
  const digits = [...roman.toLowerCase()].map((ch) => values[ch]);

  return digits.reduce((sum, value, i) => sum + (value < (digits[i + 1] ?? 0) ? -value : value), 0);
}

function sectionNumber(text: string): SectionNumber | null {
  const arabic = NUMBER_PREFIX.exec(text);

  if (arabic) {
    return { style: "arabic", parts: arabic[1].split(".").map(Number) };
  }

  const roman = ROMAN_PREFIX.exec(text);

  if (roman) {
    return { style: "roman", parts: [romanValue(roman[1])] };
  }

  return LETTER_PREFIX.test(text) ? { style: "letter", parts: [text.charCodeAt(0) - 64] } : null;
}

function chapterNumber(chapter: { number: string }): SectionNumber {
  return /^\d+$/.test(chapter.number)
    ? { style: "arabic", parts: [Number(chapter.number)] }
    : { style: "roman", parts: [romanValue(chapter.number)] };
}

/** Is `child` one of `parent`'s own subsections: 4.1 in 4, or A. in IV. */
function numberedWithin(child: SectionNumber, parent: SectionNumber) {
  if (child.style === "letter") {
    return true;
  }

  return (
    child.style === parent.style &&
    child.parts.length > parent.parts.length &&
    parent.parts.every((value, i) => child.parts[i] === value)
  );
}

type Candidate = {
  lineStart: number;
  lineEnd: number;
  text: string;
  /** Markdown depth; 0 for a plain line. */
  level: number;
  number: SectionNumber | null;
  chapter: boolean;
  /** A plain line taken as the title of the CHAPTER line before it. */
  titleLine: boolean;
};

type Working = PaperSection & {
  level: number;
  number: SectionNumber | null;
  preface: boolean;
  /** "Chapter 4", when the section began with a chapter line. */
  chapterLine: string | null;
  title: string;
  lastHeadingEnd: number;
};

function findCandidates(body: string): Candidate[] {
  const found: Candidate[] = [];
  let offset = 0;
  let expectTitle = false;

  for (const line of body.split("\n")) {
    const trimmed = line.trim();
    const lineStart = offset;
    const base = { lineStart, lineEnd: (offset += line.length + 1), titleLine: false };
    const markdown = /^(#{1,4})\s+(\S.*)$/.exec(trimmed);

    if (markdown) {
      const text = markdown[2].trim();

      expectTitle = false;
      found.push({
        ...base,
        text,
        level: markdown[1].length,
        number: sectionNumber(text),
        chapter: splitChapterLine(text) !== null,
      });
      continue;
    }

    if (trimmed === "" || PAGE_MARKER.test(trimmed)) {
      continue;
    }

    const wasExpectingTitle = expectTitle;
    const chapter = splitChapterLine(trimmed);

    expectTitle = false;

    if (trimmed.length > 120) {
      continue;
    }

    if (chapter) {
      // A prose line that starts "Chapter 4 presents ..." is not a heading.
      if (!chapter.rest || classifyHeading(chapter.rest, true) !== "other") {
        found.push({ ...base, text: trimmed, level: 0, number: null, chapter: true });
        expectTitle = !chapter.rest;
      }
    } else if (wasExpectingTitle && classifyHeading(trimmed, true) !== "other") {
      found.push({ ...base, text: trimmed, level: 0, number: null, chapter: false, titleLine: true });
    } else if (
      (NUMBER_PREFIX.test(trimmed) || ROMAN_PREFIX.test(trimmed)) &&
      // Survey items and references are numbered lines too; only one that
      // reads as a section heading counts.
      classifyHeading(trimmed, true) !== "other"
    ) {
      found.push({ ...base, text: trimmed, level: 0, number: sectionNumber(trimmed), chapter: false });
    }
  }

  return found;
}

function runningKey(text: string) {
  return text.toLowerCase().replace(/\d+/g, "").replace(/\s+/g, " ").trim();
}

/** An unrecognised heading that repeats is a running header, not a section. */
function runningHeaderKeys(candidates: Candidate[]) {
  const counts = new Map<string, number>();

  for (const c of candidates) {
    if (c.level > 0 && !c.chapter && classifyHeading(c.text, true) === "other") {
      const key = runningKey(c.text);

      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }

  return new Set([...counts].filter(([, count]) => count >= 3).map(([key]) => key));
}

/** Text that is more than headings and page markers. */
function hasText(text: string) {
  return text.split("\n").some((line) => {
    const t = line.trim();

    return t !== "" && !PAGE_MARKER.test(t) && !/^#{1,6}\s/.test(t);
  });
}

/**
 * Inside an abstract, only its own unnumbered, deeper headings stay. A number
 * ends it. A word like Results counts as the abstract's only if the paper has
 * the same kind of heading again later; otherwise it is the paper's own.
 */
function insideAbstract(prev: Working, c: Candidate, kind: PaperSectionKind, sameKindLater: boolean) {
  if (c.number) {
    return false;
  }

  if (prev.level > 0 && c.level > prev.level && ABSTRACT_PARTS.test(normalise(c.text))) {
    return kind === "other" || sameKindLater;
  }

  return null;
}

/** A numbered unrecognised heading: a subsection of `prev`, or null if no rule says. */
function numberedStays(prev: Working, number: SectionNumber, afterFindings: boolean) {
  if (prev.chapterLine !== null) {
    // Numbering restarts inside a chapter: 1., 2. or 4.1, 4.2 are its sections.
    return true;
  }

  if (prev.number === null) {
    return afterFindings ? true : null;
  }

  return numberedWithin(number, prev.number);
}

/** Does `c`, a heading that is not a section of its own kind, belong to `prev`? */
function stays(prev: Working, c: Candidate, kind: PaperSectionKind, between: string, sameKindLater: boolean) {
  if (prev.preface || c.chapter) {
    return false;
  }

  if (prev.kind === "abstract") {
    const inside = insideAbstract(prev, c, kind, sameKindLater);

    if (inside !== null) {
      return inside;
    }
  }

  if (kind !== "other" || BACK_MATTER.test(normalise(c.text))) {
    return false;
  }

  const afterFindings = prev.kind === "results" || prev.kind === "discussion";

  if (c.number) {
    const numbered = numberedStays(prev, c.number, afterFindings);

    if (numbered !== null) {
      return numbered;
    }
  }

  if (c.level > prev.level) {
    return true;
  }

  // A table caption or stray bold line after the results is still the results,
  // and so is the header of a table that opens a numbered section or one with
  // no text yet ("### 3. Methods" then "### Design Participants Exposure").
  return (
    c.number === null &&
    c.level === prev.level &&
    (afterFindings || prev.number !== null || (prev.kind !== "other" && !hasText(between)))
  );
}

export function splitPaperSections(body: string): PaperSection[] {
  const all = findCandidates(body);
  const running = runningHeaderKeys(all);
  const candidates = all.filter((c) => c.chapter || c.level === 0 || !running.has(runningKey(c.text)));
  const lastIndexOfKind = new Map<PaperSectionKind, number>();
  const sections: Working[] = [];
  let seenIntroduction = false;
  let chapterOpen = false;

  candidates.forEach((c, i) => lastIndexOfKind.set(classifyHeading(c.text, true), i));

  const onlyFiller = (between: string) =>
    between.split("\n").every((line) => {
      const t = line.trim();
      const md = /^#{1,6}\s+(\S.*)$/.exec(t);

      return t === "" || PAGE_MARKER.test(t) || (md !== null && running.has(runningKey(md[1])));
    });

  // A chapter title may wrap over lines. Once it reads as a section it is
  // complete, unless the next line keeps it reading as one.
  const takesTitleLine = (title: string, line: string) =>
    title === "" ||
    classifyHeading(title, seenIntroduction) === "other" ||
    classifyHeading(`${title} ${line}`, seenIntroduction) !== "other";

  for (const [i, c] of candidates.entries()) {
    const prev = sections.at(-1);

    if (
      chapterOpen &&
      prev &&
      !c.chapter &&
      c.number === null &&
      (c.level > 0 || c.titleLine) &&
      onlyFiller(body.slice(prev.lastHeadingEnd, c.lineStart)) &&
      takesTitleLine(prev.title, c.text)
    ) {
      prev.title = prev.title ? `${prev.title} ${c.text}` : c.text;
      prev.heading = `${prev.chapterLine} ${prev.title}`;
      prev.lastHeadingEnd = c.lineEnd;

      const titleKind = classifyHeading(prev.title, seenIntroduction);

      prev.kind = titleKind !== "other" ? titleKind : classifyHeading(prev.chapterLine!, seenIntroduction);
      seenIntroduction ||= prev.kind === "introduction";
      continue;
    }

    chapterOpen = false;

    const kind = classifyHeading(c.text, seenIntroduction);
    const sameKindLater = (lastIndexOfKind.get(kind) ?? -1) > i;

    if (prev && stays(prev, c, kind, body.slice(prev.lastHeadingEnd, c.lineStart), sameKindLater)) {
      continue;
    }

    const chapter = c.chapter ? splitChapterLine(c.text) : null;

    sections.push({
      heading: c.text,
      kind,
      start: c.lineStart,
      end: body.length,
      level: c.level,
      number: chapter ? chapterNumber(chapter) : c.number,
      preface: false,
      chapterLine: chapter?.line ?? null,
      title: chapter?.rest ?? "",
      lastHeadingEnd: c.lineEnd,
    });
    chapterOpen = c.chapter;
    seenIntroduction ||= kind === "introduction";
  }

  if (sections.length === 0 || sections[0].start > 0) {
    // Whatever comes before the first heading: usually the title page.
    const first = sections[0];

    if (first && body.slice(0, first.start).trim() === "") {
      first.start = 0;
    } else {
      sections.unshift({
        heading: "",
        kind: "other",
        start: 0,
        end: body.length,
        level: 0,
        number: null,
        preface: true,
        chapterLine: null,
        title: "",
        lastHeadingEnd: 0,
      });
    }
  }

  return sections.map((section, i) => ({
    heading: section.heading,
    kind: section.kind,
    start: section.start,
    end: sections[i + 1]?.start ?? body.length,
  }));
}
