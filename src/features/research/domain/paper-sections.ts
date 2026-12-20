// Splitting a paper's extracted text into sections, and saying what each is.
//
// Extracted text is rough: nearly every heading is `###` whatever its depth,
// a university's name repeats as a heading on every page, and a thesis chapter
// is a `CHAPTER IV` line with its title on the next. So the rules here lean on
// the heading's words, not its markdown level, and leave anything they do not
// recognise inside the section above it.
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

const NUMBER_PREFIX = /^(\d+(?:\.\d+)*)\.?\s/;
const ROMAN_PREFIX = /^[ivxlc]+\.\s/i;
const CHAPTER_LINE = /^chapter\s+(?:[ivxlc]+|\d+)$/i;
const PAGE_MARKER = /^\[Page \d+\]$/;

function normalise(heading: string) {
  return heading
    .replace(/^\s*#{1,6}\s*/, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[:.\s]+$/, "")
    .replace(/^(?:\d+(?:\.\d+)*\.?|[ivxlc]+\.)\s+/, "")
    .replace(/\s+/g, " ")
    .replace(/ of the (?:study|research)$/, "")
    .trim();
}

function kindOfPhrase(phrase: string) {
  return KIND_ORDER.find((kind) => PHRASES[kind].includes(phrase)) ?? null;
}

export function classifyHeading(heading: string, seenIntroduction: boolean): PaperSectionKind {
  const text = normalise(heading);

  // A summary opens a paper as its abstract; late in it, it is only a heading.
  if (text === "summary") {
    return seenIntroduction ? "other" : "abstract";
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

  if (/^chapter (?:iv|4)$/.test(text)) {
    return "results";
  }

  return "other";
}

type Candidate = {
  lineStart: number;
  lineEnd: number;
  text: string;
  /** Markdown depth; 0 for a plain line. */
  level: number;
  /** How many numbers the section number has: 4 is 1, 4.1 is 2. */
  depth: number | null;
  chapter: boolean;
};

type Working = PaperSection & {
  level: number;
  depth: number | null;
  preface: boolean;
  chapterLine: string | null;
  title: string;
  lastHeadingEnd: number;
};

function numberDepth(text: string) {
  const match = NUMBER_PREFIX.exec(text);

  if (match) {
    return match[1].split(".").length;
  }

  return ROMAN_PREFIX.test(text) ? 1 : null;
}

function runningKey(text: string) {
  return text.toLowerCase().replace(/\d+/g, "").replace(/\s+/g, " ").trim();
}

function findCandidates(body: string): Candidate[] {
  const found: Candidate[] = [];
  let offset = 0;

  for (const line of body.split("\n")) {
    const trimmed = line.trim();
    const lineStart = offset;
    offset += line.length + 1;

    const markdown = /^(#{1,4})\s+(\S.*)$/.exec(trimmed);

    if (markdown) {
      const text = markdown[2].trim();

      found.push({
        lineStart,
        lineEnd: offset,
        text,
        level: markdown[1].length,
        depth: numberDepth(text),
        chapter: CHAPTER_LINE.test(text),
      });
    } else if (trimmed.length <= 120 && CHAPTER_LINE.test(trimmed)) {
      found.push({ lineStart, lineEnd: offset, text: trimmed, level: 0, depth: null, chapter: true });
    } else if (trimmed.length <= 120 && (NUMBER_PREFIX.test(trimmed) || ROMAN_PREFIX.test(trimmed))) {
      // Survey items and references are numbered lines too; only one that
      // reads as a section heading counts.
      if (classifyHeading(trimmed, true) !== "other") {
        found.push({
          lineStart,
          lineEnd: offset,
          text: trimmed,
          level: 0,
          depth: numberDepth(trimmed),
          chapter: false,
        });
      }
    }
  }

  return found;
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

function stays(prev: Working, c: Candidate, kind: PaperSectionKind) {
  if (prev.preface || c.chapter) {
    return false;
  }

  // A structured abstract's Background / Methods / Results are not sections.
  if (prev.kind === "abstract" && c.level > prev.level && c.level > 0) {
    return true;
  }

  if (kind !== "other") {
    return false;
  }

  const afterFindings = prev.kind === "results" || prev.kind === "discussion";

  if (afterFindings && BACK_MATTER.test(normalise(c.text))) {
    return false;
  }

  if (c.depth !== null && prev.depth !== null) {
    return c.depth > prev.depth;
  }

  if (c.level > prev.level) {
    return true;
  }

  // A table caption or stray bold line after the results is still the results.
  return afterFindings && c.level === prev.level && c.depth === null;
}

export function splitPaperSections(body: string): PaperSection[] {
  const candidates = findCandidates(body);
  const running = runningHeaderKeys(candidates);
  const sections: Working[] = [];
  let seenIntroduction = false;
  let chapterOpen = false;

  const onlyFiller = (between: string) =>
    between.split("\n").every((line) => {
      const t = line.trim();
      const md = /^#{1,6}\s+(\S.*)$/.exec(t);

      return t === "" || PAGE_MARKER.test(t) || (md !== null && running.has(runningKey(md[1])));
    });

  for (const c of candidates) {
    const prev = sections.at(-1);

    if (!c.chapter && c.level > 0 && running.has(runningKey(c.text))) {
      continue;
    }

    // "CHAPTER IV" then its title, however many lines the title wraps over.
    if (
      chapterOpen &&
      prev &&
      !c.chapter &&
      c.level > 0 &&
      onlyFiller(body.slice(prev.lastHeadingEnd, c.lineStart))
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

    if (prev && stays(prev, c, kind)) {
      continue;
    }

    sections.push({
      heading: c.text,
      kind,
      start: c.lineStart,
      end: body.length,
      level: c.level,
      depth: c.depth,
      preface: false,
      chapterLine: c.chapter ? c.text : null,
      title: "",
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
        depth: null,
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
