import "server-only";

import { ChatMessageRole, Prisma } from "@prisma/client";
import {
  readResearchCard,
  storeResearchCard,
  type LibraryLive,
  type LibraryMatch,
  type NoSourcesCard,
  type PapersCard,
  type ProjectMatch,
  type ResearchChatCard,
} from "@/src/features/research/domain/chat-reply";
import { matchLibrary, readHeaderDoi } from "@/src/features/research/domain/library-match";
import { listLibraryCandidates, placeLibraryDocument, readLibraryDocuments, readSourcesForLibrary } from "@/src/features/research/server/library-candidates";
import { normalizeDoi } from "@/src/features/research/server/scholar/normalize";
import { existingScholarMatch, listScholarMatches } from "@/src/features/research/server/scholar/import-source";
import { searchScholarForProject } from "@/src/features/research/server/scholar/search-for-project";
import { listSourceIdsNeedingCards } from "@/src/features/research/server/sources";
import { prisma } from "@/src/lib/db/client";

export const searchUnavailableReply =
  "The paper search is unavailable right now. Try again in a minute, or add a source by hand in Sources.";
/** What a provider is told in place of a stored card: never its titles or JSON. */
export const cardHistoryText = "I showed a list of paper search results.";
export const noSourcesHistoryText = "I asked for papers to be added first.";

export const sectionCardHistoryText = "I showed a card for writing one part of the paper.";

/** What a provider is told in place of any stored card. */
export function historyTextForCard(card: ResearchChatCard) {
  if (card.kind === "section") return sectionCardHistoryText;
  return card.kind === "no-sources" ? noSourcesHistoryText : cardHistoryText;
}

/** Sources in the project in any state: cheap and owner-scoped. */
export function countProjectSources(userId: string, projectId: string) {
  return prisma.researchSource.count({ where: { userId, projectId } });
}

export function noResultsReply(query: string) {
  return `I found nothing for "${query}". Try fewer or broader words.`;
}


/** What each stored Library match is now, for this project. Reads openings of the few matched documents only. */
async function readLibraryLive(userId: string, projectId: string, ids: string[]): Promise<LibraryLive> {
  const documents = await readLibraryDocuments(userId, ids);
  const dois = new Map<string, string>();
  for (const [id, { opening }] of documents) {
    const doi = readHeaderDoi(opening);
    if (doi) dois.set(id, doi);
  }
  const sources = await readSourcesForLibrary(userId, projectId, [...documents.keys()], [...dois.values()]);
  const live: LibraryLive = {};
  for (const id of ids) {
    const document = documents.get(id);
    if (!document) { live[id] = { state: "removed" }; continue; }
    const addedAt = document.createdAt.toISOString();
    // A mergeable discovered source takes this document on adding, so it stays addable.
    const placed = placeLibraryDocument(sources, id, dois.get(id) ?? null);
    live[id] = placed?.state === "in-project" ? { state: "in-project", sourceId: placed.sourceId, addedAt } : { state: "addable", addedAt };
  }
  return live;
}

/**
 * The header DOIs of a card's Library matches, so "Show more" never repeats
 * them as web rows. Reads only those few openings. Never throws.
 */
export async function readLibraryMatchDois(userId: string, matches: readonly LibraryMatch[]): Promise<Set<string>> {
  const dois = new Set<string>();
  if (matches.length === 0) return dois;
  try {
    const documents = await readLibraryDocuments(userId, matches.map((match) => match.documentId));
    for (const { opening } of documents.values()) {
      const doi = normalizeDoi(readHeaderDoi(opening));
      if (doi) dois.add(doi);
    }
  } catch (error) {
    console.error("Reading Library DOIs failed:", error);
  }
  return dois;
}

/** Up to `limit` of the student's Library papers that fit the query. Never throws. */
export async function findLibraryMatches(userId: string, query: string, limit: number): Promise<{ matches: LibraryMatch[]; dois: Set<string> }> {
  try {
    // matchLibrary is the one looksLikePaper pass, so every ranked match is a paper.
    const candidates = await listLibraryCandidates(userId);
    const ranked = matchLibrary(query, candidates, limit);
    const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]));
    const dois = new Set<string>();
    for (const match of ranked) {
      const doi = normalizeDoi(readHeaderDoi(byId.get(match.documentId)?.opening));
      if (doi) dois.add(doi);
    }
    return { matches: ranked.map(({ documentId, title }) => ({ documentId, title })), dois };
  } catch (error) {
    console.error("Library matching failed:", error);
    return { matches: [], dois: new Set() };
  }
}

/** The no-sources card, with any Library papers that fit the suggested search. */
export async function buildNoSourcesCard(userId: string, input: { suggestQuery: string; sourceCount?: number }): Promise<NoSourcesCard> {
  const { matches } = await findLibraryMatches(userId, input.suggestQuery, 3);
  return { kind: "no-sources", ...input, ...(matches.length ? { libraryMatches: matches } : {}) };
}

/**
 * Fill each papers-card row's `projectMatch` live. Matches and cards-needed are
 * loaded once for all the cards given, and only when one is a papers card.
 * Shared by the send path and the reload path so both show the same thing.
 */
export async function annotateResearchCards(
  userId: string,
  projectId: string,
  cards: readonly (ResearchChatCard | undefined)[],
): Promise<(ResearchChatCard | undefined)[]> {
  const hasPapers = cards.some((card) => card?.kind === "papers");
  const libraryIds = [...new Set(cards.flatMap((card) =>
    card?.kind === "papers" || card?.kind === "no-sources" ? (card.libraryMatches ?? []).map((m) => m.documentId) : []))];
  if (!hasPapers && libraryIds.length === 0) return [...cards];
  const [existing, needing, live] = await Promise.all([
    hasPapers ? listScholarMatches(userId, projectId) : [],
    hasPapers ? listSourceIdsNeedingCards(userId, projectId) : [],
    libraryIds.length ? readLibraryLive(userId, projectId, libraryIds) : ({} as LibraryLive),
  ]);
  const liveFor = (matches: LibraryMatch[] | undefined) =>
    matches?.length ? { libraryLive: Object.fromEntries(matches.map((m) => [m.documentId, live[m.documentId] ?? { state: "removed" as const }])) } : {};
  const needingIds = new Set(needing);
  return cards.map((card) => {
    if (card?.kind === "no-sources") return { ...card, ...liveFor(card.libraryMatches) };
    if (card?.kind !== "papers") return card;
    return {
      ...card,
      ...liveFor(card.libraryMatches),
      results: card.results.map((row) => {
        const match = existingScholarMatch(row, existing);
        const projectMatch: ProjectMatch | null = match
          ? {
              kind: match.kind === "similar" ? "similar" : "same",
              sourceId: match.source.id,
              needsCard: needingIds.has(match.source.id),
              access: match.source.access,
            }
          : null;
        // The abstract is most of the card, and only the access label needs it: as
        // a yes or no. Adding a paper reads the text from the saved card.
        return { ...row, abstract: null, hasAbstract: Boolean(row.abstract), projectMatch };
      }),
    };
  });
}

export type ChatSearchOutcome =
  | { kind: "rate-limited"; retryAfterSeconds?: number }
  | { kind: "text"; text: string }
  | { kind: "card"; content: string };

/** Runs the free scholar search (no model, no credits) and shapes the assistant reply. */
export async function runChatPaperSearch(input: {
  userId: string;
  project: { id: string; field: string | null };
  query: string;
  fromYear?: number;
  openAccessOnly?: boolean;
}): Promise<ChatSearchOutcome> {
  const filters = {
    ...(input.fromYear !== undefined ? { fromYear: input.fromYear } : {}),
    ...(input.openAccessOnly ? { openAccessOnly: true } : {}),
  };
  // Library matching never throws and spends nothing, so it runs beside the web search.
  const [library, result] = await Promise.all([
    findLibraryMatches(input.userId, input.query, 5),
    searchScholarForProject(input),
  ]);
  const libraryOnly = (note: string): ChatSearchOutcome => library.matches.length
    ? {
        kind: "card",
        content: storeResearchCard({
          kind: "papers", query: input.query, filters, results: [], pages: [], failedProviders: [],
          libraryMatches: library.matches, note,
        }),
      }
    : { kind: "text", text: note };
  if (!result.ok) {
    return result.reason === "rate-limited"
      ? { kind: "rate-limited", retryAfterSeconds: result.retryAfterSeconds }
      : libraryOnly(searchUnavailableReply);
  }
  // A paper already in the Library shows once, in the Library group.
  const rows = result.results.filter((row) => {
    const doi = normalizeDoi(row.doi);
    return !(doi && library.dois.has(doi));
  });
  if (rows.length === 0) return libraryOnly(noResultsReply(input.query));
  const card: PapersCard = {
    kind: "papers",
    query: input.query,
    filters,
    results: rows,
    pages: result.pages,
    failedProviders: result.failed,
    ...(result.searchedFor ? { searchedFor: result.searchedFor } : {}),
    ...(library.matches.length ? { libraryMatches: library.matches } : {}),
  };
  return { kind: "card", content: storeResearchCard(card) };
}

/**
 * Saves the student's message and the assistant's reply together. Returns null
 * when the existing session is not the caller's.
 */
export async function saveChatExchange(input: {
  scope: Record<string, unknown>;
  existingSessionId: string | null;
  newSessionData: Prisma.ChatSessionUncheckedCreateInput;
  userText: string;
  assistantContent: string;
}) {
  const askedAt = new Date();
  const messages = [
    { role: ChatMessageRole.USER, content: input.userText, createdAt: askedAt },
    { role: ChatMessageRole.ASSISTANT, content: input.assistantContent, createdAt: new Date(askedAt.getTime() + 1) },
  ];
  const select = {
    id: true, title: true, updatedAt: true, _count: { select: { messages: true } },
    // The newest message is the assistant reply just saved; cards post its id back.
    messages: { select: { id: true }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1 },
  } satisfies Prisma.ChatSessionSelect;
  try {
    const session = input.existingSessionId
      ? await prisma.chatSession.update({
          where: { ...input.scope, id: input.existingSessionId },
          data: { updatedAt: new Date(), messages: { create: messages } },
          select,
        })
      : await prisma.chatSession.create({
          data: { ...input.newSessionData, messages: { create: messages } },
          select,
        });
    return {
      id: session.id,
      title: session.title,
      updatedAt: session.updatedAt,
      messageCount: session._count?.messages ?? messages.length,
      assistantMessageId: session.messages?.[0]?.id,
      isNew: !input.existingSessionId,
    };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2025" || error.code === "P2003")) {
      return null;
    }
    throw error;
  }
}

/** The card as a reload would show it, from stored content. */
export async function readAnnotatedCard(userId: string, projectId: string, content: string) {
  const card = readResearchCard(content);
  if (!card) return null;
  return (await annotateResearchCards(userId, projectId, [card]))[0] ?? null;
}
