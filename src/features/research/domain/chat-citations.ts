import { BARE_CITATION_PATTERNS } from "@/src/features/research/domain/bare-citations";
import { MAX_SOURCES_PER_PROJECT } from "@/src/features/research/domain/limits";

export const RESEARCH_CHAT_CITATION_RULE =
  "- After each claim about the papers, cite only the 1 to 3 sources that directly support it. Three is a hard maximum per claim, including across separate brackets. " +
  "The only allowed citation format is [S<number>], using the exact label from the source pack, one bracket per source, such as [S1][S3]. " +
  "Never use bare numbers, numeric ranges, comma-separated labels, source IDs, or the whole pack, " +
  "or write authors, years, or titles as citations. If no source supports a claim, say so.";

type ChatCitationPart =
  | { kind: "text"; value: string }
  | { kind: "citation"; sourceId: string | null };

// Leave ordinary bracketed prose alone. Treat malformed labels in a citation
// group as unresolved, so valid neighbours still produce their own chips.
const citationLike = /^(?:@|S(?:\d|\b))/i;
const bracketed = /\[([^[\]]*)(?:\]|(?=\[|$))/g;
const packNumber = /^S?(\d+)$/i;
const bareNumber = /^\d+$/;
const bareRange = /^(\d+)\s*[-–]\s*(\d+)$/;
const stableId = /^@([A-Za-z0-9_-]+)$/;

function resolveLabel(label: string, sourceIds: readonly string[]): (string | null)[] {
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

/** Turn model text into prose and app-owned citations scoped to this reply. */
export function segmentResearchChatCitations(text: string, sourceIds: readonly string[]): ChatCitationPart[] {
  const sanitized = BARE_CITATION_PATTERNS.reduce((value, pattern) => value.replace(pattern, "[@]"), text);
  const parts: ChatCitationPart[] = [];
  let cursor = 0;
  for (const match of sanitized.matchAll(bracketed)) {
    const labels = match[1].split(",").map((label) => label.trim());
    const isNumeric = labels[0] && labels.every((label) => !label || bareNumber.test(label) || bareRange.test(label));
    if (!isNumeric && !labels.some((label) => citationLike.test(label))) continue;
    if (match.index > cursor) parts.push({ kind: "text", value: sanitized.slice(cursor, match.index) });
    if (match[0].endsWith("]")) {
      for (const label of labels) {
        for (const sourceId of resolveLabel(label, sourceIds)) parts.push({ kind: "citation", sourceId });
      }
    } else {
      parts.push({ kind: "citation", sourceId: null });
    }
    cursor = match.index + match[0].length;
  }
  if (cursor < sanitized.length) parts.push({ kind: "text", value: sanitized.slice(cursor) });
  return parts;
}
