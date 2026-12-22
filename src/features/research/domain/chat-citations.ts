import {
  BARE_CITATION_PATTERNS,
  NARRATIVE_CITATION_PATTERN,
  SURNAME_PARTICLES,
} from "@/src/features/research/domain/bare-citations";
import { MAX_SOURCES_PER_PROJECT } from "@/src/features/research/domain/limits";

export const RESEARCH_CHAT_CITATION_RULE =
  "- After each claim about the papers, cite only the 1 to 3 sources that directly support it. Three is a hard maximum per claim, including across separate brackets. " +
  "Put each citation right after the claim it supports, not once at the end of a paragraph. " +
  "Copy labels exactly as the notes show them, one label per bracket. " +
  "When a claim comes from a numbered finding, cite that finding: [S2.3] is source 2, finding 3. " +
  "Cite the source alone, such as [S1], only for something that is not a numbered finding, such as its aim, method, sample or limitations, or when you are not sure which finding it is. " +
  "Never write page numbers; the app adds them. " +
  "Never use bare numbers, numeric ranges, comma-separated labels, source IDs, or the whole pack, " +
  "or write authors, years, or titles as citations. If no source supports a claim, say so. " +
  "Don't write a year in brackets after author names; the citation chip shows it.";

type ChatCitationPart =
  | { kind: "text"; value: string }
  | { kind: "citation"; sourceId: string | null; findingId?: string };

type FindingIdsBySource = Readonly<Record<string, readonly string[]>>;

/** Each source's first author's family name and year, by source id. */
export type ChatCitationAuthors = Readonly<Record<string, { family?: string | null; year?: number | null }>>;

// Leave ordinary bracketed prose alone. Treat malformed labels in a citation
// group as unresolved, so valid neighbours still produce their own chips.
const citationLike = /^(?:@|S(?:\d|\b))/i;
const bracketed = /\[([^[\]]*)(?:\]|(?=\[|$))/g;
const packNumber = /^S?(\d+)$/i;
const bareNumber = /^\d+$/;
const bareRange = /^(\d+)\s*[-–]\s*(\d+)$/;
const stableId = /^@([A-Za-z0-9_-]+)(?:#([A-Za-z0-9_-]*))?$/;
const findingLabel = /^S(\d+)\.(\d+)$/i;
const pageLabel = /^(?:p|pp|page|pages)\.?\s*\d/i;

const labelBracket = /\[([^[\]【】]*)\]|【([^[\]【】†]*(?:†[^】]*)?)】/g;
const zeroWidth = /[\u200b-\u200d\u2060\ufeff]/g;
const daggerTail = /†[\s\S]*?(?=,\s*S\d|$)/gi;
const modelLabel = /^S\d+(?:\.F?\d+)?$/i;

/**
 * Rewrite the other ways a model writes a pack label to the one the app reads:
 * `[S1.F2]` to `[S1.2]`, `【S1】` and `【S1†L3-L5】` to `[S1]`, and no
 * zero-width characters inside the bracket. For raw model text, before anything
 * looks for citations in it. A bracket holding anything but labels, and the
 * page numbers that may follow one, is left exactly as written.
 */
export function normaliseCitationLabels(text: string): string {
  return text.replace(labelBracket, (group: string, square: string | undefined, lenticular: string | undefined, offset: number) => {
    const inner = (square ?? lenticular ?? "").replace(zeroWidth, "").replace(daggerTail, "");
    const labels = inner.split(",").map((label) => label.trim());
    const isCitation = labels.some((label) => modelLabel.test(label)) && labels.every((label) =>
      !label || modelLabel.test(label) || pageLabel.test(label) || bareNumber.test(label) || bareRange.test(label));
    if (!isCitation) return group;
    const label = `[${inner.replace(/\.F(?=\d)/gi, ".")}]`;
    // Markdown reads "[S1](2021)", and "[S1]: Morgan" at the start of a line, as
    // links, which 【S1】 was not.
    const next = text[offset + group.length];
    const before = text.slice(text.lastIndexOf("\n", offset) + 1, offset);
    const isLink = next === "(" || (next === ":" && !/\p{L}/u.test(before));
    return label !== group && isLink ? `${label} ` : label;
  });
}

type Resolved = { sourceId: string | null; findingId?: string };

function resolveLabel(
  label: string,
  sourceIds: readonly string[],
  findingIdsBySource: FindingIdsBySource,
): Resolved[] {
  const finding = findingLabel.exec(label);
  if (finding) {
    const sourceId = sourceIds[Number(finding[1]) - 1] ?? null;
    // A missing finding, or one on a card from before ids, cites the paper.
    const findingId = sourceId ? findingIdsBySource[sourceId]?.[Number(finding[2]) - 1] : undefined;
    return [findingId ? { sourceId, findingId } : { sourceId }];
  }

  return resolveSourceLabel(label, sourceIds).map((sourceId) => ({ sourceId }));
}

function resolveSourceLabel(label: string, sourceIds: readonly string[]): (string | null)[] {
  const number = packNumber.exec(label);
  if (number) return [sourceIds[Number(number[1]) - 1] ?? null];

  const range = bareRange.exec(label);
  if (range) {
    const first = Number(range[1]);
    const last = Number(range[2]);
    if (!Number.isSafeInteger(first) || last < first) return [null];
    if (last - first < MAX_SOURCES_PER_PROJECT) {
      return Array.from({ length: last - first + 1 }, (_, offset) => sourceIds[first + offset - 1] ?? null);
    }
    // Keep every in-pack citation from an oversized range without generating
    // an unbounded number of warning badges for the out-of-pack tail.
    return [
      ...(first === 0 ? [null] : []),
      ...sourceIds.slice(Math.max(0, first - 1), last),
      ...(last > sourceIds.length ? [null] : []),
    ];
  }

  const id = stableId.exec(label)?.[1];
  return [id && sourceIds.includes(id) ? id : null];
}

/** The finding id a stored `@<sourceId>#<findingId>` label names, if any. */
function storedFindingId(label: string): string | undefined {
  return stableId.exec(label)?.[2] || undefined;
}

const particles = new Set(SURNAME_PARTICLES);
const chipInRun = /^[ \t\u00a0]{0,8}\[([^[\]]*)\]/;
const firstAuthorEnd = /\s+(?:et\s+al\.?|&|and)(?=\s|$)|\s*\(/;
const yearIn = /\(\s*((?:19|20)\d{2})/;

/** "van der Berg" and "Berg" name the same person; case and apostrophes never matter. */
function surnameKey(name: string): string {
  const words = name.toLowerCase().replace(/’/g, "'").trim().split(/\s+/);
  while (words.length > 1 && particles.has(words[0])) words.shift();
  return words.join(" ");
}

/**
 * True when "Morgan and De Leon (2021)" is directly followed by a run of chips
 * (spaces or non-breaking spaces between) and any one of them has a source with
 * that first author and that year: the prose then names that chip's own paper,
 * and is not an unsourced citation.
 */
function namesItsChip(
  match: string,
  after: string,
  sourceIds: readonly string[],
  findingIdsBySource: FindingIdsBySource,
  authors: ChatCitationAuthors,
): boolean {
  const year = Number(yearIn.exec(match)?.[1]);
  const key = surnameKey(match.split(firstAuthorEnd)[0]);
  // The run is the chips directly after the name; it ends at the first other text.
  let rest = after;
  for (let chip = chipInRun.exec(rest); chip; chip = chipInRun.exec(rest)) {
    for (const label of chip[1].split(",")) {
      const [resolved] = resolveLabel(label.trim(), sourceIds, findingIdsBySource);
      const source = resolved?.sourceId ? authors[resolved.sourceId] : undefined;
      if (source?.family && source.year === year && surnameKey(source.family) === key) return true;
    }
    rest = rest.slice(chip[0].length);
  }
  return false;
}

/** Turn model text into prose and app-owned citations scoped to this reply. */
export function segmentResearchChatCitations(
  text: string,
  sourceIds: readonly string[],
  findingIdsBySource: FindingIdsBySource = {},
  authors: ChatCitationAuthors = {},
): ChatCitationPart[] {
  const sanitized = BARE_CITATION_PATTERNS.reduce(
    // The patterns have no named groups, so the last two arguments are the
    // offset and the whole string.
    (value, pattern) => value.replace(pattern, (match: string, ...rest: unknown[]) => {
      const offset = rest.at(-2) as number;
      const whole = rest.at(-1) as string;
      const keep = pattern === NARRATIVE_CITATION_PATTERN &&
        namesItsChip(match, whole.slice(offset + match.length), sourceIds, findingIdsBySource, authors);
      return keep ? match : "[@]";
    }),
    normaliseCitationLabels(text),
  );
  const parts: ChatCitationPart[] = [];
  let cursor = 0;
  for (const match of sanitized.matchAll(bracketed)) {
    const labels = match[1].split(",").map((label) => label.trim());
    const isNumeric = labels[0] && labels.every((label) => !label || bareNumber.test(label) || bareRange.test(label));
    if (!isNumeric && !labels.some((label) => citationLike.test(label))) continue;
    if (match.index > cursor) parts.push({ kind: "text", value: sanitized.slice(cursor, match.index) });
    if (match[0].endsWith("]")) {
      // The model is told never to write pages, and the app adds them. A page
      // label it wrote anyway is dropped, with the bare numbers that follow it
      // ("pp. 12, 14").
      let afterPage = false;
      for (const label of labels) {
        if (pageLabel.test(label)) {
          afterPage = true;
          continue;
        }
        if (afterPage && (bareNumber.test(label) || bareRange.test(label))) continue;
        afterPage = false;
        for (const resolved of resolveLabel(label, sourceIds, findingIdsBySource)) {
          const findingId = resolved.sourceId ? (resolved.findingId ?? storedFindingId(label)) : undefined;
          parts.push(findingId ? { kind: "citation", sourceId: resolved.sourceId, findingId } : { kind: "citation", sourceId: resolved.sourceId });
        }
      }
    } else {
      parts.push({ kind: "citation", sourceId: null });
    }
    cursor = match.index + match[0].length;
  }
  if (cursor < sanitized.length) parts.push({ kind: "text", value: sanitized.slice(cursor) });
  return parts;
}

const closedBracket = /\[([^[\]]*)\]/g;

/**
 * Rewrite `[S2.3]` to the stable `[@<sourceId>#<findingId>]` before a reply is
 * stored, so a card edited later cannot retarget an old chip. `[S2]` is left
 * alone; a finding that cannot be named becomes `[S2]`. Other label styles are
 * read as these (see `normaliseCitationLabels`). Prose is untouched.
 */
export function storeFindingCitations(
  text: string,
  sourceIds: readonly string[],
  findingIdsBySource: FindingIdsBySource,
): string {
  return normaliseCitationLabels(text).replace(closedBracket, (group, inner: string) => {
    if (!inner.split(",").some((label) => findingLabel.test(label.trim()))) return group;
    const rewritten = inner
      .split(",")
      .map((piece) => {
        const label = piece.trim();
        const finding = findingLabel.exec(label);
        if (!finding) return piece;
        const [resolved] = resolveLabel(label, sourceIds, findingIdsBySource);
        const stored = resolved.sourceId && resolved.findingId
          ? `@${resolved.sourceId}#${resolved.findingId}`
          : `S${finding[1]}`;
        return piece.replace(label, stored);
      })
      .join(",");
    return `[${rewritten}]`;
  });
}

const storedPackLabel = /^S(\d+)(?:\.\d+)?$/i;

/**
 * Name a stored reply's `[S2]` by the source it meant: `[@<sourceId>]`, read
 * against the papers that reply was given (its `researchSourceIds`). Stored
 * replies keep `[S2]` for a whole paper, and a later turn's pack may number
 * papers differently. An old `[S2.3]` cites its paper. A label past the given
 * papers, and anything that is not a pack label, is left as it was.
 */
export function stableSourceCitations(text: string, sourceIds: readonly string[]): string {
  if (sourceIds.length === 0) return text;
  return text.replace(closedBracket, (group, inner: string) => {
    const pieces = inner.split(",");
    if (!pieces.some((piece) => storedPackLabel.test(piece.trim()))) return group;
    const named = pieces.map((piece) => {
      const label = piece.trim();
      const number = storedPackLabel.exec(label)?.[1];
      const sourceId = number ? sourceIds[Number(number) - 1] : undefined;
      return sourceId ? piece.replace(label, `@${sourceId}`) : piece;
    });
    return `[${named.join(",")}]`;
  });
}

/** The source ids a text cites as stored `[@id]` / `[@id#finding]`, in citation order, once each. */
export function citedSourceIds(text: string): string[] {
  const ids: string[] = [];
  for (const [, inner] of text.matchAll(closedBracket)) {
    for (const piece of inner.split(",")) {
      const id = stableId.exec(piece.trim())?.[1];
      if (id && !ids.includes(id)) ids.push(id);
    }
  }
  return ids;
}

const closedBracketWithSpace = /([ \t]*)\[([^[\]]*)\]/g;

/**
 * Rewrite stored `[@<sourceId>#<findingId>]` and `[@<sourceId>]` back to this
 * pack's `[S2.3]` and `[S2]` for the history a new turn sends the model. The
 * citation rule forbids source ids, and history written in them would teach
 * the model to copy them. A finding this pack does not number cites its paper.
 * A source not in this pack becomes its `cites` text, such as `(Okano 2019)`,
 * once per bracket and after any pack labels; without one it is dropped, and a
 * bracket left empty goes with the space before it. Everything else is untouched.
 */
export function historyFindingCitations(
  text: string,
  sourceIds: readonly string[],
  findingIdsBySource: FindingIdsBySource,
  cites: Readonly<Record<string, string>> = {},
): string {
  return text.replace(closedBracketWithSpace, (group, space: string, inner: string, offset: number, whole: string) => {
    const pieces = inner.split(",");
    if (!pieces.some((piece) => stableId.test(piece.trim()))) return group;
    const outside: string[] = [];
    const kept = pieces.flatMap((piece) => {
      const label = piece.trim();
      const stored = stableId.exec(label);
      if (!stored) return [piece];
      const source = sourceIds.indexOf(stored[1]);
      if (source === -1) {
        const cite = Object.hasOwn(cites, stored[1]) ? cites[stored[1]] : undefined;
        if (cite && !outside.includes(cite)) outside.push(cite);
        return [];
      }
      const finding = stored[2] ? (findingIdsBySource[stored[1]] ?? []).indexOf(stored[2]) : -1;
      return [piece.replace(label, finding === -1 ? `S${source + 1}` : `S${source + 1}.${finding + 1}`)];
    });
    if (kept.length === 0 && outside.length === 0) {
      // A dropped bracket takes its space along, unless another bracket follows.
      return whole[offset + group.length] === "[" ? space : "";
    }
    // A dropped first label leaves the next one's leading space behind.
    const labelled = kept.length > 0 ? `[${kept.join(",").trimStart()}]` : "";
    const lead = space || (offset === 0 ? "" : " ");
    return `${kept.length > 0 ? space : lead}${[labelled, ...outside].filter(Boolean).join(" ")}`;
  });
}
