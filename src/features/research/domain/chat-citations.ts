import { BARE_CITATION_PATTERNS } from "@/src/features/research/domain/bare-citations";

export const RESEARCH_CHAT_CITATION_RULE =
  "- After each claim about the papers, cite only the 1 to 3 sources that directly support it. Three is a hard maximum per claim, including across separate brackets. " +
  "Use one bracket per source, such as [S1][S3]. Never group labels with commas, cite the whole pack, " +
  "or write authors, years, or titles as citations. If no source supports a claim, say so.";

type ChatCitationPart =
  | { kind: "text"; value: string }
  | { kind: "citation"; sourceId: string | null };

// Leave ordinary bracketed prose alone. Treat malformed labels in a citation
// group as unresolved, so valid neighbours still produce their own chips.
const citationLike = /^(?:@|S(?:\d|\b))/i;
const bracketed = /\[([^[\]]*)(?:\]|(?=\[|$))/g;
const packNumber = /^S(\d+)$/i;
const stableId = /^@([A-Za-z0-9_-]+)$/;

/** Turn model text into prose and app-owned citations scoped to this reply. */
export function segmentResearchChatCitations(text: string, sourceIds: readonly string[]): ChatCitationPart[] {
  const sanitized = BARE_CITATION_PATTERNS.reduce((value, pattern) => value.replace(pattern, "[@]"), text);
  const parts: ChatCitationPart[] = [];
  let cursor = 0;
  for (const match of sanitized.matchAll(bracketed)) {
    const labels = match[1].split(",").map((label) => label.trim());
    if (!labels.some((label) => citationLike.test(label))) continue;
    if (match.index > cursor) parts.push({ kind: "text", value: sanitized.slice(cursor, match.index) });
    if (match[0].endsWith("]")) {
      for (const label of labels) {
        const number = packNumber.exec(label);
        const id = stableId.exec(label)?.[1];
        const sourceId = number ? sourceIds[Number(number[1]) - 1] ?? null
          : id && sourceIds.includes(id) ? id : null;
        parts.push({ kind: "citation", sourceId });
      }
    } else {
      parts.push({ kind: "citation", sourceId: null });
    }
    cursor = match.index + match[0].length;
  }
  if (cursor < sanitized.length) parts.push({ kind: "text", value: sanitized.slice(cursor) });
  return parts;
}
