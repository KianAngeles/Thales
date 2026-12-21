// Splitting a paper's extracted text into sections, and saying what each is.
//
// Extracted text is rough: nearly every heading is `###` whatever its depth,
// a university's name repeats as a heading on every page, and a thesis chapter
// is a `CHAPTER IV` line with its title on the next. So the rules here lean on
// the heading's words and numbers, not its markdown level. A heading they do
// not recognise stays inside the section above it when it reads as one of its
// subheadings (deeper, numbered or lettered other than as the next main
// section, a caption after the findings, a table header under a heading with
// no text yet) and otherwise starts a section of its own. Numbers are followed
// by the main series (4., 5., or IV., V.), which only a heading recognised by
// its words can open: see mainNumbering(). A recognised heading starts its own
// section, except where a section opens with an introduction of its own ("3.1
// Introduction" under "3. Methods"), or results and discussion with a method.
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
    "discussion of findings",
    "discussion of results",
    "implications",
  ],
  limitations: ["limitations"],
  methods: [
    "method",
    "methods",
    "methodology",
    "research methodology",
    "materials and methods",
    "research design",
  ],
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
// Two digits at most: "2019 cohort" and "120 Journal of Education" are not numbered.
const NUMBER_PREFIX = /^(\d{1,2}(?:\.\d+)*)\.?\s/;
const ROMAN_PREFIX = new RegExp(`^(${ROMAN})\\.\\s`, "i");
const LETTER_PREFIX = /^[A-Z]\.\s+/;
// "Chapter 4", "CHAPTER IV - RESULTS", "Chapter 5: Discussion", "Chapter 4. Results".
const CHAPTER_LINE = new RegExp(
  `^(chapter\\s+(${ROMAN}|\\d+))\\b(?:\\s*[-\\u2013\\u2014:.]\\s*|\\s+|$)(.*)$`,
  "i",
);
const PAGE_MARKER = /^\[Page \d+\]$/;

/** Longer than this, a `#` line is text: extraction keeps real headings far shorter. */
const MAX_HEADING_CHARS = 200;
/** A heading by its `#`s, at any depth. */
export const HEADING_LINE = new RegExp(`^#{1,6}\\s(?!\\s*\\S.{${MAX_HEADING_CHARS}})`);

function normalise(heading: string) {
  return heading
    .replace(/^\s*#{1,6}\s*/, "")
    .replace(LETTER_PREFIX, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/(^|[^:.\s])[:.\s]+$/, "$1")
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

/**
 * "Data Analysis" or "Analysis of Data", alone or with its presentation or
 * interpretation. Not "Data Collection and Data Analysis" or "Data Analysis
 * and Statistical Software", which are how the study was done.
 */
function namesDataAnalysis(heading: string) {
  const text = normalise(heading);

  return /^(?:data analysis|analysis of data)(?:,? (?:and )?(?:presentation|interpretation)(?: of (?:data|findings|results))?)*$/.test(
    splitChapterLine(text)?.rest ?? text,
  );
}

/** Chapter four of a thesis: "Presentation and Discussion of Findings". Alone, that discussion is one. */
const PRESENTS_AND_DISCUSSES =
  /^(?:presentation|(?:data )?analysis|interpretation)\b.*\bdiscussion of (?:the )?(?:findings|results)$/;

/** In chapter four, the discussion of the findings is where a thesis reports them. */
const DISCUSSES_FINDINGS = /\bdiscussion of (?:the )?(?:findings|results)\b/;

/** What a heading says its section is, by its words alone. */
export function classifyHeading(heading: string, seenIntroduction: boolean): PaperSectionKind {
  const kind = classifyByPhrase(heading, seenIntroduction);

  return kind === "other" && namesDataAnalysis(heading) ? "results" : kind;
}

/**
 * Results by its data analysis alone. In a paper that also has a results
 * section, that heading is the statistics part of its methods.
 */
function isOnlyDataAnalysis(heading: string) {
  return namesDataAnalysis(heading) && classifyByPhrase(heading, true) === "other";
}

function classifyByPhrase(heading: string, seenIntroduction: boolean): PaperSectionKind {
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
    const isFour = /^(?:iv|4)$/.test(chapter.number);

    if (isFour && (titled === "other" || DISCUSSES_FINDINGS.test(chapter.rest))) {
      return "results";
    }

    return titled;
  }

  if (PRESENTS_AND_DISCUSSES.test(text)) {
    return "results";
  }

  const whole = kindOfPhrase(text);

  if (whole) {
    return whole;
  }

  // A long phrase inside a longer title: "Presentation, Analysis and
  // Interpretation of Data". Short words alone never match this way, or
  // "Effect of teaching methods" would be a method section.
  const spaced = ` ${text.replace(/,/g, "")} `;

  // "Results, Analysis and Discussion of Findings" is left to its parts below.
  for (const kind of KIND_ORDER) {
    if (
      PHRASES[kind].some(
        (p) => p.split(" ").length >= 3 && !DISCUSSES_FINDINGS.test(p) && spaced.includes(` ${p} `),
      )
    ) {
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

type SectionNumber = {
  style: "chapter" | "roman" | "arabic" | "letter" | "roman lower";
  parts: number[];
};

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
    const upper = roman[1] === roman[1].toUpperCase();

    return { style: upper ? "roman" : "roman lower", parts: [romanValue(roman[1])] };
  }

  return LETTER_PREFIX.test(text) ? { style: "letter", parts: [text.charCodeAt(0) - 64] } : null;
}

// A chapter line is a main section of its own style, so that no "1." or "5."
// inside the chapter is taken for the next chapter.
const CHAPTER_NUMBER: SectionNumber = { style: "chapter", parts: [] };

/** Outline order: a lettered heading after a numbered one is a part of it. */
const OUTLINE_ORDER: SectionNumber["style"][] = ["chapter", "roman", "arabic", "letter", "roman lower"];

function isFindings(kind: PaperSectionKind) {
  return kind === "results" || kind === "discussion";
}

/** "3.1 Introduction" under one of these introduces the section, not the paper. */
function mayHaveIntroduction(kind: PaperSectionKind) {
  return isFindings(kind) || kind === "methods" || kind === "literature";
}

function outranks(a: SectionNumber, b: SectionNumber) {
  return OUTLINE_ORDER.indexOf(a.style) < OUTLINE_ORDER.indexOf(b.style);
}

/**
 * Follows the numbers of a paper's main sections. The rule in plain words:
 *
 * - The first recognised heading with a number opens the series. Until then a
 *   number may be the title page's ("3 College of Education"), so it says nothing.
 * - A recognised heading with a later number moves the series on.
 * - An unrecognised one does so too, until a list (1., 2., ...) has begun inside
 *   the section. Then it must be the very next main number and not the list's
 *   next item: after 4. Results, 1., 2. a 5. is a new section, but not after
 *   4. Results, 1., 2., 3., 4.
 * - A main heading printed again takes the series back to it: the paper itself
 *   after its contents list, or a heading repeated on the next page.
 * - Any other number (a lower one, 5.1, another style) is inside the section.
 *
 * Returns whether a heading's number is a main section's; null if it cannot
 * tell because no series is open yet. `above` is the section it comes after.
 */
function mainNumbering() {
  let main: { style: SectionNumber["style"]; value: number } | null = null;
  const printed = new Set<string>();
  /** The last item of the list inside the main section; 0 if none has begun. */
  let listItem = 0;

  return (
    { text, number }: { text: string; number: SectionNumber },
    kind: PaperSectionKind,
    above: Working | undefined,
  ): boolean | null => {
    const recognised = kind !== "other";
    const { style, parts } = number;
    const [value] = parts;
    const whole = parts.length === 1;
    const printedAs = `${parts.join(".")} ${normalise(text)}`;
    const moveOn = () => {
      main = { style, value };
      printed.add(printedAs);
      listItem = 0;

      return true;
    };

    if (style === "chapter") {
      return moveOn();
    }

    // A book chapter with its own "1. Introduction" is numbered like a paper;
    // a methods or results chapter that opens with one is not.
    if (main?.style === "chapter" && kind === "introduction" && !(above && mayHaveIntroduction(above.kind))) {
      return moveOn();
    }

    if (main === null) {
      if (recognised) {
        // "A. Background" under "I. The Problem" is not what the series counts.
        return above?.number && outranks(above.number, number) ? null : moveOn();
      }

      return above?.number?.style === style && parts.length > above.number.parts.length ? false : null;
    }

    if (style !== main.style) {
      return false;
    }

    const nextInList = value === listItem + 1;
    const movesOn = recognised
      ? value > main.value || printed.has(printedAs) || (whole && value === main.value && !nextInList)
      : whole &&
        value > main.value &&
        (listItem === 0 || (value === main.value + 1 && !nextInList));

    if (movesOn) {
      return moveOn();
    }

    if (whole) {
      listItem = value;
    }

    return false;
  };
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
  /** Where the last line of text before it starts, headings and page markers aside; -1 if none. */
  lastTextAt: number;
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
  let lastTextAt = -1;

  for (const line of body.split("\n")) {
    const trimmed = line.trim();
    const lineStart = offset;
    const base = { lineStart, lineEnd: (offset += line.length + 1), titleLine: false, lastTextAt };
    const markdown = /^(#{1,4})\s+(\S.*)$/.exec(trimmed);

    if (trimmed !== "" && !PAGE_MARKER.test(trimmed) && !HEADING_LINE.test(trimmed)) {
      lastTextAt = lineStart;
    }

    if (markdown && markdown[2].length <= MAX_HEADING_CHARS) {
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
      // A prose line that starts "Chapter 4 presents ..." is not a heading,
      // and a sentence ends in a full stop.
      if (!trimmed.endsWith(".") && (!chapter.rest || classifyHeading(chapter.rest, true) !== "other")) {
        found.push({ ...base, text: trimmed, level: 0, number: null, chapter: true });
        expectTitle = !chapter.rest;
      }
    } else if (wasExpectingTitle && classifyHeading(trimmed, true) !== "other") {
      found.push({ ...base, text: trimmed, level: 0, number: null, chapter: false, titleLine: true });
    } else if (
      (NUMBER_PREFIX.test(trimmed) || ROMAN_PREFIX.test(trimmed)) &&
      // Survey items and references are numbered lines too; only one that
      // reads as a section heading counts.
      classifyHeading(trimmed, true) !== "other" &&
      !(isOnlyDataAnalysis(trimmed) && trimmed.endsWith("."))
    ) {
      found.push({ ...base, text: trimmed, level: 0, number: sectionNumber(trimmed), chapter: false });
    }
  }

  return found;
}

function runningKey(text: string) {
  return text.toLowerCase().replace(/\d+/g, "").replace(/\s+/g, " ").trim();
}

const exactKey = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * The lines a paper prints on every page, which are not sections: a school's
 * name as a header, a "DOI ... Page | 617" footer. An unrecognised heading is
 * one if its exact text occurs 3 or more times, or, when only a page number
 * in it changes, if most of its occurrences sit next to a `[Page N]` marker.
 * "Experiment 1, 2, 3" repeat too, but mid-page.
 */
function runningLines(body: string, candidates: Candidate[]) {
  const lines = body.split("\n");
  // For each line: past blank lines, bare page numbers and other headings, is
  // a page marker next? Worked out in one pass each way.
  const besideMarker = new Map<number, boolean>();
  const starts: number[] = [];
  let offset = 0;

  for (const line of lines) {
    starts.push(offset);
    offset += line.length + 1;
  }

  const pass = (order: number[]) => {
    let marker = false;

    for (const i of order) {
      const t = lines[i].trim();

      besideMarker.set(starts[i], marker || besideMarker.get(starts[i]) === true);

      if (PAGE_MARKER.test(t)) {
        marker = true;
      } else if (t !== "" && !/^\d+$/.test(t) && !HEADING_LINE.test(t)) {
        marker = false;
      }
    }
  };
  const order = [...lines.keys()];

  pass(order);
  pass(order.reverse());

  const nextToMarker = (c: Candidate) => besideMarker.get(c.lineStart) === true;

  const unrecognised = candidates.filter(
    (c) => c.level > 0 && !c.chapter && classifyHeading(c.text, true) === "other",
  );
  const group = (key: (text: string) => string) => {
    const groups = new Map<string, Candidate[]>();

    for (const c of unrecognised) {
      const found = groups.get(key(c.text));

      if (found) {
        found.push(c);
      } else {
        groups.set(key(c.text), [c]);
      }
    }

    return groups;
  };
  const exact = new Set(
    [...group(exactKey)].filter(([, found]) => found.length >= 3).map(([key]) => key),
  );
  const loose = new Set(
    [...group(runningKey)]
      .filter(([, found]) => found.length >= 3 && found.filter(nextToMarker).length > found.length / 2)
      .map(([key]) => key),
  );

  return (text: string) => exact.has(exactKey(text)) || loose.has(runningKey(text));
}

/**
 * An abstract ends at the next heading, unless that is one of its own: an
 * unnumbered, deeper structured-abstract heading (Background, Methods, ...)
 * whose kind comes again later in the paper. Otherwise "Results" is the
 * paper's own section, not the abstract's.
 */
function insideAbstract(prev: Working, c: Candidate, kind: PaperSectionKind, sameKindLater: boolean) {
  return (
    c.number === null &&
    prev.level > 0 &&
    c.level > prev.level &&
    ABSTRACT_PARTS.test(normalise(c.text)) &&
    (kind === "other" || sameKindLater)
  );
}

type StayContext = {
  sameKindLater: boolean;
  absorbIntoAbstract: boolean;
  /** What mainNumbering() says of `c`'s number; null too if it has none. */
  isMain: boolean | null;
};

/** Does `c` belong to the section `prev`, rather than start one of its own? */
function stays(prev: Working, c: Candidate, kind: PaperSectionKind, context: StayContext) {
  if (prev.preface || c.chapter) {
    return false;
  }

  if (prev.kind === "abstract") {
    return context.absorbIntoAbstract && insideAbstract(prev, c, kind, context.sameKindLater);
  }

  const afterFindings = isFindings(prev.kind);

  if (kind !== "other") {
    // A section that opens with its own introduction or summary goes on after
    // it, and results may open with their method. At the same level it is the
    // paper's own section: some print Methods last.
    const subsection = c.number ? context.isMain === false : prev.level > 0 && c.level > prev.level;
    const opening =
      kind === "introduction" || kind === "abstract"
        ? mayHaveIntroduction(prev.kind)
        : (kind === "methods" || kind === "literature") && afterFindings;

    return subsection && opening;
  }

  if (BACK_MATTER.test(normalise(c.text))) {
    return false;
  }

  if (c.number) {
    // With no main series yet, a number under findings is one of its subsections.
    return context.isMain === null ? afterFindings : !context.isMain;
  }

  if (c.level > prev.level) {
    return true;
  }

  // A table caption or stray bold line after the results is still the results,
  // and so is the header of a table that opens a numbered section or one with
  // no text yet ("### 3. Methods" then "### Design Participants Exposure").
  return (
    c.level === prev.level &&
    (afterFindings || prev.number !== null || (prev.kind !== "other" && c.lastTextAt < prev.lastHeadingEnd))
  );
}

/** Past this, an abstract that took in its sub-headings has taken in the paper. */
const MAX_ABSTRACT_CHARS = 5_000;

/** A chapter's title may wrap over this many lines; what follows is not its title. */
const MAX_TITLE_LINES = 5;

/** Headings are compared with each other, so a crafted file with tens of thousands would hold up a request. */
const MAX_HEADINGS = 3_000;

/** The sections of a paper; one "other" section when it has too many headings to split. */
export function splitPaperSections(body: string): PaperSection[] {
  const candidates = findCandidates(body);

  if (candidates.length > MAX_HEADINGS) {
    return [{ heading: "", kind: "other", start: 0, end: body.length }];
  }

  const sections = splitWith(body, candidates, true);

  return sections.some((s) => s.kind === "abstract" && s.end - s.start > MAX_ABSTRACT_CHARS)
    ? splitWith(body, candidates, false)
    : sections;
}

function splitWith(body: string, all: Candidate[], absorbIntoAbstract: boolean): PaperSection[] {
  const isRunning = runningLines(body, all);
  const candidates = all.filter((c) => c.chapter || c.level === 0 || !isRunning(c.text));
  const lastIndexOfKind = new Map<PaperSectionKind, number>();
  const sections: Working[] = [];
  let seenIntroduction = false;
  let chapterOpen = false;
  let titleLines = 0;
  const isMainNumber = mainNumbering();
  const isPlainResults = (c: Candidate) =>
    classifyHeading(c.text, true) === "results" && (c.chapter || !isOnlyDataAnalysis(c.text));
  const lastPlainResults = candidates.findLastIndex(isPlainResults);
  let seenPlainResults = false;

  candidates.forEach((c, i) => lastIndexOfKind.set(classifyHeading(c.text, true), i));

  const onlyFiller = (between: string) =>
    between.split("\n").every((line) => {
      const t = line.trim();
      const md = /^#{1,6}\s+(\S.*)$/.exec(t);

      return t === "" || PAGE_MARKER.test(t) || (md !== null && isRunning(md[1]));
    });

  // A chapter title may wrap over lines. Once it reads as a section it is
  // complete, unless the next line keeps it reading as one.
  const takesTitleLine = (title: string, line: string) => {
    const joined = classifyHeading(`${title} ${line}`.trim(), seenIntroduction) !== "other";

    if (title !== "" && classifyHeading(title, seenIntroduction) !== "other") {
      return joined;
    }

    // An unfinished title takes the line if that makes it read as a section;
    // a line that is a section on its own is not part of the title.
    return joined || classifyHeading(line, seenIntroduction) === "other";
  };

  for (const [i, c] of candidates.entries()) {
    const prev = sections.at(-1);

    if (
      chapterOpen &&
      titleLines < MAX_TITLE_LINES &&
      prev &&
      !c.chapter &&
      c.number === null &&
      (c.level > 0 || c.titleLine) &&
      onlyFiller(body.slice(prev.lastHeadingEnd, c.lineStart)) &&
      takesTitleLine(prev.title, c.text)
    ) {
      titleLines++;
      prev.title = prev.title ? `${prev.title} ${c.text}` : c.text;
      prev.heading = `${prev.chapterLine} ${prev.title}`;
      prev.lastHeadingEnd = c.lineEnd;

      prev.kind = classifyHeading(prev.heading, seenIntroduction);
      seenIntroduction ||= prev.kind === "introduction";
      continue;
    }

    chapterOpen = false;

    let kind = classifyHeading(c.text, seenIntroduction);
    const onlyAnalysis = !c.chapter && isOnlyDataAnalysis(c.text);
    const chapter = c.chapter ? splitChapterLine(c.text) : null;
    const number = chapter ? CHAPTER_NUMBER : c.number;

    if (onlyAnalysis && (seenPlainResults || lastPlainResults > i)) {
      // A numbered line of plain text that is not a section is only a list item.
      if (c.level === 0) {
        continue;
      }

      kind = "other";
    }

    // "3.4" straight after "3. The Study" is inside it, whatever that title says.
    const nested =
      onlyAnalysis &&
      number !== null &&
      prev?.number?.style === number.style &&
      prev.number.parts.length < number.parts.length &&
      prev.number.parts[0] === number.parts[0];
    const isMain = nested ? false : number && isMainNumber({ text: c.text, number }, kind, prev);

    // "3.4 Data Analysis" is how the study was done, not what it found.
    if (onlyAnalysis && (number ? !isMain : prev?.kind === "methods" && prev.level > 0 && c.level > prev.level)) {
      kind = "other";
    }

    if (onlyAnalysis && kind === "other" && c.level === 0) {
      continue;
    }

    const context = {
      sameKindLater: (lastIndexOfKind.get(kind) ?? -1) > i,
      absorbIntoAbstract,
      isMain,
    };

    if (prev && stays(prev, c, kind, context)) {
      continue;
    }

    sections.push({
      heading: c.text,
      kind,
      start: c.lineStart,
      end: body.length,
      level: c.level,
      number,
      preface: false,
      chapterLine: chapter?.line ?? null,
      title: chapter?.rest ?? "",
      lastHeadingEnd: c.lineEnd,
    });
    chapterOpen = c.chapter;
    titleLines = 0;
    seenIntroduction ||= kind === "introduction";
    seenPlainResults ||= isPlainResults(c);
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
