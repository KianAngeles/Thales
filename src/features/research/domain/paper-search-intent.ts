import { scholarSearchLengths } from "./scholar";

export type PaperSearchRequest = { query: string; fromYear?: number; openAccessOnly?: boolean };

const exclusion = /\b(?:my sources|my papers|the sources|in my project|i added|i uploaded|attached)\b/i;
const politeness = String.raw`(?:(?:can|could|would|will) you\s+|please\s+|kindly\s+)*`;
const verb = "(?:find|search(?: for)?|look(?: up| for)|suggest|recommend|show me|get me|give me|pull up)";
const filler = String.raw`(?:(?:me|us|some|a few|any|recent|good|relevant|new|the latest)\s+)*`;
const noun = "(?:papers|articles|studies|journals|sources|literature|references|research)";
const preposition = "(?:on|about|for|regarding|related to|covering)";

const request = new RegExp(
  String.raw`^${politeness}(?<verb>${verb}\s+)?${filler}(?<oa>open[- ]access\s+)?${filler}${noun}\s+${preposition}\s+(?<query>.+)$`,
  "i",
);
const yearPhrase = /\b(?:since|from|after)\s+((?:19|20)\d{2})\b/i;

/** null when the text is not a request to find papers. Pure. */
export function parsePaperSearchRequest(text: string): PaperSearchRequest | null {
  if (text.length > scholarSearchLengths.query.max) return null;
  const clean = text.replace(/\s+/g, " ").trim();
  if (exclusion.test(clean)) return null;
  const match = request.exec(clean);
  if (!match?.groups) return null;
  const { verb: hasVerb, oa, query: rawQuery } = match.groups;
  if (!hasVerb && !oa) return null;

  let query = rawQuery;
  const result: PaperSearchRequest = { query: "" };
  const year = yearPhrase.exec(query);
  if (year) {
    result.fromYear = Number(year[1]);
    query = query.replace(yearPhrase, " ");
  }
  if (oa) result.openAccessOnly = true;
  query = query.replace(/\s+/g, " ").replace(/^[\s.,;:!?]+|[\s.,;:!?]+$/g, "");
  if (query.length < scholarSearchLengths.query.min || query.length > scholarSearchLengths.query.max) return null;
  result.query = query;
  return result;
}

/** Body `intent` that makes a chat message an explicit paper search. */
export const PAPER_SEARCH_INTENT = "paper-search";
