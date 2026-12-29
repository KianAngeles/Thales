import type { ChatReplyFlagReason } from "@prisma/client";
import { z } from "zod";
import type { GuidancePoint } from "./advice-mood";
import type { ScholarResult } from "./scholar";
import type { MissingPart } from "./write-handoff";
import { citedSourceIds, normaliseCitationLabels, stableSourceCitations } from "./chat-citations";
import { isReplyFlagReason } from "./reply-flags";

export const continueResearchReply = "Continue from where you stopped, without repeating the previous points.";
/** No provider can take the question with even its fewest papers. */
export const researchReplyTooLarge = "This question needs more of your papers than the AI can read at once. Ask about fewer papers, or try again later.";
export const researchReplyFailure = "The reply could not be finished. Your message is saved — try asking again.";

// Keep this in Research assistant storage only. Strip it from the transcript
// before display and before it goes back to a provider. No schema is needed.
const interruptedPrefix = "\u001eresearch-chat:interrupted\n";

export function storeResearchReply(text: string, interrupted: boolean) {
  const content = text.replace(/^\u001e+/, "");
  return interrupted ? interruptedPrefix + content : content;
}

export type ProjectMatch = {
  kind: "same" | "similar"; sourceId: string; needsCard: boolean;
  /** What the matching source holds now, so its row says so. */
  access?: "FULL_TEXT" | "ABSTRACT_ONLY" | "METADATA_ONLY";
};
/**
 * projectMatch and hasAbstract are filled live and never stored. The browser
 * gets hasAbstract in place of the abstract's text.
 */
export type PaperCardRow = ScholarResult & { projectMatch?: ProjectMatch | null; hasAbstract?: boolean };
export type LibraryMatch = { documentId: string; title: string };
/** libraryLive is filled live from the student's Library and is never stored. */
export type LibraryLive = Record<string, { state: "addable" | "in-project" | "removed"; sourceId?: string; addedAt?: string }>;
export type PapersCard = {
  kind: "papers";
  query: string;
  filters: { fromYear?: number; openAccessOnly?: boolean };
  results: PaperCardRow[];
  /** Opaque next-page cursors from discovery, so "Show more" can continue. */
  pages: unknown[];
  failedProviders: string[];
  /** The keywords searched, when they were not the query as typed. */
  searchedFor?: string;
  /** Up to 5 of the student's own Library documents that fit the query. */
  libraryMatches?: LibraryMatch[];
  libraryLive?: LibraryLive;
  /** A line shown when the web search gave nothing but the Library did. */
  note?: string;
};
/** sourceCount: sources in the project (any state), when none can be read yet. */
export type NoSourcesCard = {
  kind: "no-sources"; suggestQuery: string; sourceCount?: number;
  /** Up to 3 Library documents that fit suggestQuery. */
  libraryMatches?: LibraryMatch[];
  libraryLive?: LibraryLive;
};

/** What running a section card left behind. Never the part's text or aiContent. */
export type SectionCardOutcome =
  | { status: "written"; mode: "STRUCTURE" | "DRAFT"; sectionId: string; at: string }
  | { status: "coached"; sectionId: string; at: string; points: GuidancePoint[]; provider?: string; wasBackup?: boolean };
export type SectionCard = {
  kind: "section";
  sectionId: string | null;
  /** Parts to choose from when the request was ambiguous or named a chapter. */
  candidateIds: string[];
  missingPart: MissingPart | null;
  /** Papers just added from the papers card above this one. */
  pickedSourceIds: string[];
  /** A format named in the request, if any. */
  format: string | null;
  outcome: SectionCardOutcome | null;
};
export type ResearchChatCard = PapersCard | NoSourcesCard | SectionCard;

export const SECTION_CARD_MAX_CANDIDATES = 30;
export const SECTION_CARD_MAX_PICKED = 25;
/** Coach's points as a card stores them: at most this many, each this long. */
export const SECTION_CARD_MAX_POINTS = 12;
export const SECTION_CARD_MAX_CONSIDERATIONS = 12;
export const SECTION_CARD_MAX_POINT_TEXT = 1000;

/** The reason Structure and Draft wait while picked papers are still being read. */
export function waitingForPapers(count: number) {
  return `Waiting for ${count} ${count === 1 ? "paper" : "papers"} to finish reading.`;
}

const cardPrefix = "\u001eresearch-chat:card\n";
export const researchCardUnreadable = "This result could not be shown. Search again.";

const optionalText = z.string().max(2000).nullish();
const MAX_STORED_PDF_LINKS = 6;
const PMCID = /^PMC\d{1,10}$/;
const pdfLinkSchema = z.object({ url: z.string().max(2000), license: z.string().max(2000).nullable(), repository: z.boolean() });
const scholarResultSchema = z.object({
  key: z.string().max(600),
  provider: z.enum(["openalex", "crossref", "semanticscholar", "arxiv"]),
  externalId: z.string().max(600),
  doi: z.string().max(600).nullable(),
  title: z.string().max(2000),
  authors: z.array(z.object({ family: z.string().max(300), given: z.string().max(300).nullable() })).max(100),
  year: z.number().int().nullable(),
  publication: z.string().max(1000).nullable(),
  publisher: optionalText,
  volume: optionalText,
  issue: optionalText,
  pages: optionalText,
  type: z.string().max(200).nullable(),
  abstract: z.string().max(20000).nullable(),
  citedByCount: z.number().nullable(),
  isOpenAccess: z.boolean(),
  pdfUrl: z.string().max(2000).nullable(),
  pdfReuseLicense: optionalText,
  pdfLinks: z.array(pdfLinkSchema).max(MAX_STORED_PDF_LINKS).optional(),
  pmcid: z.string().regex(PMCID).nullish(),
  landingUrl: z.string().max(2000).nullable(),
});
const missingPartSchema = z.object({ slot: z.string().max(200), title: z.string().max(200), chapterSlot: z.string().max(200) });
const guidancePointSchema = z.object({
  decision: z.string().max(SECTION_CARD_MAX_POINT_TEXT),
  considerations: z.array(z.string().max(SECTION_CARD_MAX_POINT_TEXT)).max(SECTION_CARD_MAX_CONSIDERATIONS),
  justifyAgainst: z.string().max(SECTION_CARD_MAX_POINT_TEXT),
});
const libraryMatchSchema = z.object({ documentId: z.string().max(100), title: z.string().max(2000) });
const cardSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("papers"),
    query: z.string().max(300),
    filters: z.object({ fromYear: z.number().int().optional(), openAccessOnly: z.boolean().optional() }),
    results: z.array(scholarResultSchema).max(25),
    pages: z.array(z.unknown()).max(10),
    failedProviders: z.array(z.string().max(100)).max(10),
    searchedFor: z.string().max(300).optional(),
    libraryMatches: z.array(libraryMatchSchema).max(5).optional(),
    note: z.string().max(300).optional(),
  }),
  z.object({
    kind: z.literal("no-sources"), suggestQuery: z.string().max(300), sourceCount: z.number().int().min(0).optional(),
    libraryMatches: z.array(libraryMatchSchema).max(3).optional(),
  }),
  z.object({
    kind: z.literal("section"),
    sectionId: z.string().max(100).nullable(),
    candidateIds: z.array(z.string().max(100)).max(SECTION_CARD_MAX_CANDIDATES),
    missingPart: missingPartSchema.nullable(),
    pickedSourceIds: z.array(z.string().max(100)).max(SECTION_CARD_MAX_PICKED),
    format: z.string().max(100).nullable(),
    outcome: z.discriminatedUnion("status", [
      z.object({
        status: z.literal("written"),
        mode: z.enum(["STRUCTURE", "DRAFT"]),
        sectionId: z.string().max(100),
        at: z.string().max(40),
      }),
      z.object({
        status: z.literal("coached"),
        sectionId: z.string().max(100),
        at: z.string().max(40),
        points: z.array(guidancePointSchema).max(SECTION_CARD_MAX_POINTS),
        // Which AI coached. An odd value costs only its line, never the card.
        provider: z.string().max(40).optional().catch(undefined),
        wasBackup: z.boolean().optional().catch(undefined),
      }),
    ]).nullable(),
  }),
]);

const rowStringCaps: Record<string, number> = {
  key: 600, externalId: 600, doi: 600, title: 2000, publication: 1000, publisher: 2000, volume: 2000,
  issue: 2000, pages: 2000, type: 200, abstract: 20000, pdfUrl: 2000, pdfReuseLicense: 2000, landingUrl: 2000,
};

// Repair a live row so one long author list or abstract cannot lose the card.
function sanitizeRow(row: unknown) {
  if (!row || typeof row !== "object") return null;
  const copy: Record<string, unknown> = { ...(row as Record<string, unknown>) };
  for (const [field, cap] of Object.entries(rowStringCaps)) {
    if (typeof copy[field] === "string") copy[field] = (copy[field] as string).slice(0, cap);
  }
  if (Array.isArray(copy.authors)) {
    copy.authors = copy.authors.slice(0, 100).map((author) => {
      if (!author || typeof author !== "object") return author;
      const { family, given } = author as Record<string, unknown>;
      return {
        family: typeof family === "string" ? family.slice(0, 300) : family,
        given: typeof given === "string" ? given.slice(0, 300) : given,
      };
    });
  }
  if (Array.isArray(copy.pdfLinks)) {
    copy.pdfLinks = copy.pdfLinks.flatMap((link) => {
      const parsed = pdfLinkSchema.safeParse(link);
      return parsed.success ? [parsed.data] : [];
    }).slice(0, MAX_STORED_PDF_LINKS);
  }
  // A bad PMCID only costs the Europe PMC attempt, never the row.
  if (copy.pmcid !== undefined && copy.pmcid !== null && !(typeof copy.pmcid === "string" && PMCID.test(copy.pmcid))) delete copy.pmcid;
  const parsed = scholarResultSchema.safeParse(copy);
  return parsed.success ? parsed.data : null;
}

/** The card without its live Library state, which is never stored. */
function withoutLive<T extends { libraryLive?: unknown }>(card: T): Omit<T, "libraryLive"> {
  const stored: Record<string, unknown> = { ...card };
  delete stored.libraryLive;
  return stored as Omit<T, "libraryLive">;
}

// Only ScholarResult fields are written: no projectMatch, ticket or user id.
// Rows are repaired or dropped, never thrown on; card-level fields still throw.
export function storeResearchCard(card: ResearchChatCard) {
  if (card.kind === "papers") {
    const results = card.results.map(sanitizeRow).filter((row) => row !== null);
    return cardPrefix + JSON.stringify({ ...withoutLive(card), results });
  }
  if (card.kind === "section") {
    // Named fields only: nothing from the part, no aiContent, whatever the caller passed.
    const { outcome } = card;
    return cardPrefix + JSON.stringify({
      kind: "section",
      sectionId: card.sectionId,
      candidateIds: card.candidateIds,
      missingPart: card.missingPart && { slot: card.missingPart.slot, title: card.missingPart.title, chapterSlot: card.missingPart.chapterSlot },
      pickedSourceIds: card.pickedSourceIds,
      format: card.format,
      outcome: outcome === null ? null : outcome.status === "written"
        ? { status: "written", mode: outcome.mode, sectionId: outcome.sectionId, at: outcome.at }
        : { status: "coached", sectionId: outcome.sectionId, at: outcome.at, points: outcome.points, provider: outcome.provider, wasBackup: outcome.wasBackup },
    });
  }
  return cardPrefix + JSON.stringify(withoutLive(card));
}

export function readResearchCard(content: string): ResearchChatCard | null {
  if (!content.startsWith(cardPrefix)) return null;
  try {
    const parsed = cardSchema.safeParse(JSON.parse(content.slice(cardPrefix.length)));
    return parsed.success ? (parsed.data as ResearchChatCard) : null;
  } catch {
    return null;
  }
}

export function readResearchReply(content: string):
  | { text: string; interrupted: true }
  | { text: string; card?: ResearchChatCard } {
  if (content.startsWith(cardPrefix)) {
    const card = readResearchCard(content);
    return card ? { text: "", card } : { text: researchCardUnreadable };
  }
  return content.startsWith(interruptedPrefix)
    ? { text: content.slice(interruptedPrefix.length), interrupted: true as const }
    : { text: content };
}

const trailingMarkdownLabel = /(?:^|\n)[ \t]*(?:[-+*]|\d+[.)]|>|#{1,6}(?:[ \t]+[^\n]*)?)\s*$/;
const completeSentence = /[.!?…]+(?:[*_`"'’”)\u200b-\u200d\u2060\ufeff]|[ \t]*\[(?:S\d|@|\d)[^\]\n]*\])*(?=\s|$)/giu;

/** Keep complete prose and its trailing citations; drop the unfinished tail. */
export function trimInterruptedResearchReply(text: string) {
  // Raw model text: a citation in another label style still ends its sentence.
  const prose = normaliseCitationLabels(text).trimEnd();
  let end = 0;
  for (const boundary of prose.matchAll(/\r?\n[ \t]*\r?\n|\r?\n(?=[ \t]*(?:[-+*]|\d+[.)])(?:[ \t]|$))/g)) {
    end = boundary.index;
  }
  for (const sentence of prose.matchAll(completeSentence)) {
    const before = prose.slice(prose.lastIndexOf("\n", sentence.index - 1) + 1, sentence.index);
    if (!/\p{L}/u.test(before) || /(?:\b(?:e\.g|i\.e|et al)|\b[A-Z])$/u.test(before)) continue;
    end = Math.max(end, sentence.index + sentence[0].length);
  }
  const complete = prose.slice(0, end).replace(trailingMarkdownLabel, "").trim();
  return /[\p{L}\p{N}]/u.test(complete) ? complete : "";
}

// Keep this in Research assistant storage only, like the interrupted marker:
// it labels a question the student re-asked after flagging a reply.
const askAgainPrefix = "\u001eresearch-chat:ask-again:";

/** Why a question was asked again: a flag's reason, or `ALL` for "Ask again using all". */
export type AskAgainReason = ChatReplyFlagReason | "ALL";

export function storeAskAgainQuestion(text: string, reason: AskAgainReason) {
  return `${askAgainPrefix}${reason}\n${text.replace(/^\u001e+/, "")}`;
}

export function readAskAgainQuestion(content: string): { text: string; reason: AskAgainReason } | null {
  if (!content.startsWith(askAgainPrefix)) return null;
  const end = content.indexOf("\n", askAgainPrefix.length);
  if (end < 0) return null;
  const reason = content.slice(askAgainPrefix.length, end);
  return reason === "ALL" || isReplyFlagReason(reason) ? { text: content.slice(end + 1), reason } : null;
}

/** How many of the latest model replies count as the conversation's follow-up papers. */
const RECENT_CITING_REPLIES = 2;

/**
 * The papers the last two model replies cited, most recent reply first, in
 * citation order within a reply, once each. Oldest-first messages. Cards are
 * not model replies and are skipped; a flagged reply still counts. A stored
 * `[S2]` is read against the papers that reply was given.
 */
export function recentCitedSourceIds(
  messages: readonly { role: string; content: string; researchSourceIds?: readonly string[] | null }[],
): string[] {
  const ids: string[] = [];
  let replies = 0;
  for (let index = messages.length - 1; index >= 0 && replies < RECENT_CITING_REPLIES; index -= 1) {
    const message = messages[index];
    if (message.role !== "ASSISTANT" || message.content.startsWith(cardPrefix)) continue;
    replies += 1;
    const text = stableSourceCitations(readResearchReply(message.content).text, message.researchSourceIds ?? []);
    for (const id of citedSourceIds(text)) if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

/**
 * The question a reply answered: the nearest earlier student message that is
 * not the "Continue" instruction. An ask-again message counts, as the question
 * it re-asked, without its marker.
 */
export function findRealQuestion(
  messages: readonly { id: string; role: string; content: string }[],
  replyId: string,
): { id: string; content: string } | null {
  const at = messages.findIndex((message) => message.id === replyId);
  if (at < 0) return null;
  for (let index = at - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.role !== "USER" || message.content === continueResearchReply) continue;
    const text = (readAskAgainQuestion(message.content)?.text ?? message.content).trim();
    if (text) return { id: message.id, content: text };
  }
  return null;
}
