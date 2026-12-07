import "server-only";

import { ChatMessageRole, Prisma } from "@prisma/client";
import {
  readResearchCard,
  storeResearchCard,
  type PapersCard,
  type ProjectMatch,
  type ResearchChatCard,
} from "@/src/features/research/domain/chat-reply";
import { scholarSearchLengths } from "@/src/features/research/domain/scholar";
import { existingScholarMatch, listScholarMatches } from "@/src/features/research/server/scholar/import-source";
import { searchScholarForProject } from "@/src/features/research/server/scholar/search-for-project";
import { listSourcesNeedingCards } from "@/src/features/research/server/sources";
import { prisma } from "@/src/lib/db/client";

export const searchUnavailableReply =
  "The paper search is unavailable right now. Try again in a minute, or add a source by hand in Sources.";
/** What a provider is told in place of a stored card: never its titles or JSON. */
export const cardHistoryText = "I showed a list of paper search results.";
export const noSourcesHistoryText = "I asked for papers to be added first.";

/** What a provider is told in place of any stored card. */
export const sectionCardHistoryText = "I showed a card for writing one part of the paper.";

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

export function suggestQueryFor(project: { title: string; researchQuestion?: string | null }) {
  return (project.researchQuestion?.trim() || project.title).trim().slice(0, scholarSearchLengths.query.max);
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
  if (!cards.some((card) => card?.kind === "papers")) return [...cards];
  const [existing, needing] = await Promise.all([
    listScholarMatches(userId, projectId),
    listSourcesNeedingCards(userId, projectId),
  ]);
  const needingIds = new Set(needing.map((source) => source.id));
  return cards.map((card) => {
    if (card?.kind !== "papers") return card;
    return {
      ...card,
      results: card.results.map((row) => {
        const match = existingScholarMatch(row, existing);
        const projectMatch: ProjectMatch | null = match
          ? {
              kind: match.kind === "similar" ? "similar" : "same",
              sourceId: match.source.id,
              needsCard: needingIds.has(match.source.id),
            }
          : null;
        return { ...row, projectMatch };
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
  const result = await searchScholarForProject(input);
  if (!result.ok) {
    return result.reason === "rate-limited"
      ? { kind: "rate-limited", retryAfterSeconds: result.retryAfterSeconds }
      : { kind: "text", text: searchUnavailableReply };
  }
  if (result.results.length === 0) return { kind: "text", text: noResultsReply(input.query) };
  const card: PapersCard = {
    kind: "papers",
    query: input.query,
    filters: {
      ...(input.fromYear !== undefined ? { fromYear: input.fromYear } : {}),
      ...(input.openAccessOnly ? { openAccessOnly: true } : {}),
    },
    results: result.results,
    pages: result.pages,
    failedProviders: result.failed,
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
