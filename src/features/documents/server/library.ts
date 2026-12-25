import "server-only";

import { cache } from "react";
import { ChatSessionSurface, DocumentOrigin } from "@prisma/client";
import { prisma } from "@/src/lib/db/client";
import { getOptionalOnboardedAppUser } from "@/src/server/auth/session";
import { MASTERED_INTERVAL_DAYS } from "@/src/features/flashcards/domain/maturity";

/** How many chats are named per document in the Library panel. */
const CHATS_PER_DOCUMENT = 3;

export type DocumentStudyFacts = {
  masteredCount: number;
  dueCount: number;
  /** The latest card review or quiz attempt on this document, if any. */
  lastStudiedAt: Date | null;
  bestScorePercent: number | null;
  attemptCount: number;
  chats: Array<{ id: string; title: string }>;
};

type DocumentRef = {
  id: string;
  flashcardSet: { id: string } | null;
  quizSet: { id: string } | null;
};

function latest(a: Date | null, b: Date | null) {
  if (!a) {
    return b;
  }

  if (!b) {
    return a;
  }

  return a > b ? a : b;
}

function percent(correct: number, total: number) {
  return Math.round((correct / total) * 100);
}

/**
 * What the Library shows per document beyond what exists: mastery, when it
 * was last studied, the best quiz score, the number of tries, and the chats
 * that used it.
 *
 * Four queries for the whole page rather than four per document. Collection
 * quizzes are not counted here: they belong to the collection, not to any one
 * of its documents.
 */
export async function getDocumentStudyFacts(
  userId: string,
  documents: readonly DocumentRef[],
): Promise<Map<string, DocumentStudyFacts>> {
  const setToDocument = new Map<string, string>();
  const quizToDocument = new Map<string, string>();

  for (const document of documents) {
    if (document.flashcardSet) {
      setToDocument.set(document.flashcardSet.id, document.id);
    }

    if (document.quizSet) {
      quizToDocument.set(document.quizSet.id, document.id);
    }
  }

  const setIds = [...setToDocument.keys()];
  const quizIds = [...quizToDocument.keys()];
  const documentIds = documents.map((document) => document.id);
  const now = new Date();

  const [reviewed, mastered, due, attempts, chats] = await Promise.all([
    setIds.length === 0
      ? []
      : prisma.flashcard.groupBy({
          by: ["flashcardSetId"],
          where: { flashcardSetId: { in: setIds }, flashcardSet: { userId } },
          _max: { lastReviewedAt: true },
        }),
    setIds.length === 0
      ? []
      : prisma.flashcard.groupBy({
          by: ["flashcardSetId"],
          where: {
            flashcardSetId: { in: setIds },
            flashcardSet: { userId },
            lastReviewedAt: { not: null },
            intervalDays: { gte: MASTERED_INTERVAL_DAYS },
          },
          _count: { _all: true },
        }),
    setIds.length === 0
      ? []
      : prisma.flashcard.groupBy({
          by: ["flashcardSetId"],
          where: { flashcardSetId: { in: setIds }, flashcardSet: { userId }, dueAt: { lte: now } },
          _count: { _all: true },
        }),
    quizIds.length === 0
      ? []
      : prisma.quizAttempt.findMany({
          where: { quizSetId: { in: quizIds }, quizSet: { userId }, totalQuestions: { gt: 0 } },
          select: { quizSetId: true, correctAnswers: true, totalQuestions: true, createdAt: true },
        }),
    documentIds.length === 0
      ? []
      : prisma.chatSession.findMany({
          // Saved conversations only: widget threads expire within a day and
          // are not something the student would go back to.
          where: { userId, surface: ChatSessionSurface.WORKSPACE, documentId: { in: documentIds } },
          orderBy: { updatedAt: "desc" },
          take: 200,
          select: { id: true, title: true, documentId: true },
        }),
  ]);

  const facts = new Map<string, DocumentStudyFacts>(
    documents.map((document) => [
      document.id,
      { masteredCount: 0, dueCount: 0, lastStudiedAt: null, bestScorePercent: null, attemptCount: 0, chats: [] },
    ]),
  );

  for (const row of reviewed) {
    const entry = facts.get(setToDocument.get(row.flashcardSetId) ?? "");

    if (entry) {
      entry.lastStudiedAt = latest(entry.lastStudiedAt, row._max.lastReviewedAt);
    }
  }

  for (const row of mastered) {
    const entry = facts.get(setToDocument.get(row.flashcardSetId) ?? "");

    if (entry) {
      entry.masteredCount = row._count._all;
    }
  }

  for (const row of due) {
    const entry = facts.get(setToDocument.get(row.flashcardSetId) ?? "");

    if (entry) {
      entry.dueCount = row._count._all;
    }
  }

  for (const attempt of attempts) {
    const entry = facts.get(quizToDocument.get(attempt.quizSetId) ?? "");

    if (entry) {
      const score = percent(attempt.correctAnswers, attempt.totalQuestions);

      entry.attemptCount += 1;
      entry.bestScorePercent = Math.max(entry.bestScorePercent ?? 0, score);
      entry.lastStudiedAt = latest(entry.lastStudiedAt, attempt.createdAt);
    }
  }

  for (const chat of chats) {
    const entry = chat.documentId ? facts.get(chat.documentId) : undefined;

    if (entry && entry.chats.length < CHATS_PER_DOCUMENT) {
      entry.chats.push({ id: chat.id, title: chat.title });
    }
  }

  return facts;
}

export type LibraryTotals = {
  documentCount: number;
  /** Documents with a summary, flashcards and a quiz: "Ready to study". */
  readyCount: number;
  flashcardCount: number;
  lastStudiedAt: Date | null;
};

/**
 * The summary strip, over the whole library rather than the page on screen.
 * There is no page count: it is never stored, so the strip leaves that cell
 * out instead of guessing.
 */
export const getLibraryTotalsForCurrentUser = cache(async (): Promise<LibraryTotals> => {
  const appUser = await getOptionalOnboardedAppUser();

  if (!appUser) {
    return { documentCount: 0, readyCount: 0, flashcardCount: 0, lastStudiedAt: null };
  }

  const inLibrary = { userId: appUser.id, origin: DocumentOrigin.LIBRARY };

  const [documentCount, readyCount, flashcardCount, lastReview, lastAttempt] = await Promise.all([
    prisma.document.count({ where: inLibrary }),
    prisma.document.count({
      where: {
        ...inLibrary,
        summary: { isNot: null },
        flashcardSet: { is: { cards: { some: {} } } },
        quizSet: { is: { questions: { some: {} } } },
      },
    }),
    prisma.flashcard.count({ where: { flashcardSet: { userId: appUser.id, document: { is: inLibrary } } } }),
    prisma.flashcard.aggregate({
      where: { flashcardSet: { userId: appUser.id, document: { is: inLibrary } } },
      _max: { lastReviewedAt: true },
    }),
    prisma.quizAttempt.aggregate({
      where: { quizSet: { userId: appUser.id, document: { is: inLibrary } } },
      _max: { createdAt: true },
    }),
  ]);

  return {
    documentCount,
    readyCount,
    flashcardCount,
    lastStudiedAt: latest(lastReview._max.lastReviewedAt, lastAttempt._max.createdAt),
  };
});

/**
 * How many of the student's research projects use each document as a source.
 * Distinct projects, not source rows: one project holding the same paper twice
 * is still one project to lose the PDF. Owner-scoped, and one query for every
 * document on the page.
 */
export async function getResearchUseCounts(
  userId: string,
  documentIds: readonly string[],
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();

  if (documentIds.length === 0) {
    return counts;
  }

  const rows = await prisma.researchSource.findMany({
    where: { userId, documentId: { in: [...documentIds] } },
    distinct: ["documentId", "projectId"],
    select: { documentId: true, projectId: true },
  });

  // `distinct` already collapses repeats; the Set keeps the count honest
  // even if a caller's rows ever arrive undeduplicated.
  const projects = new Map<string, Set<string>>();

  for (const row of rows) {
    if (row.documentId) {
      const seen = projects.get(row.documentId) ?? new Set<string>();

      seen.add(row.projectId);
      projects.set(row.documentId, seen);
    }
  }

  for (const [documentId, seen] of projects) {
    counts.set(documentId, seen.size);
  }

  return counts;
}
