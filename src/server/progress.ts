import "server-only";

import { ProgressEventType, type Prisma, type PrismaClient } from "@prisma/client";
import { getZonedDayKey } from "@/src/lib/time/zone";

type ProgressWriter = Pick<PrismaClient, "progressEvent"> | Prisma.TransactionClient;

export type ProgressEventMetadata = {
  regenerated?: boolean;
  correctAnswers?: number;
  totalQuestions?: number;
  cardsReviewed?: number;
  // A collection-backed event has no documentId to join a title from, so the
  // name is denormalized into the event itself. Kept as a name rather than an
  // id: this is a historical record, and a renamed or deleted collection
  // should not rewrite what the feed said happened.
  collectionName?: string;
};

export async function recordProgressEvent(
  writer: ProgressWriter,
  input: {
    type: ProgressEventType;
    userId: string;
    documentId?: string | null;
    metadata?: ProgressEventMetadata;
  },
) {
  return writer.progressEvent.create({
    data: {
      type: input.type,
      userId: input.userId,
      documentId: input.documentId ?? null,
      metadata: input.metadata
        ? (input.metadata as Prisma.InputJsonValue)
        : undefined,
    },
  });
}

// Reviews arrive one card at a time, but a review session is one act of
// studying. This keeps a single rolling event per local day and counts cards
// into it, so a 40-card session lights one square instead of forty.
export async function recordFlashcardReviewActivity(
  writer: ProgressWriter,
  input: {
    userId: string;
    timeZone: string;
    reviewedAt?: Date;
  },
) {
  const reviewedAt = input.reviewedAt ?? new Date();
  const dayKey = getZonedDayKey(reviewedAt, input.timeZone);

  // At most one of these rows exists per local day, so looking back two days
  // always covers today's no matter the zone offset — cheaper and less
  // fragile than converting local midnight into a UTC instant.
  const candidates = await writer.progressEvent.findMany({
    where: {
      userId: input.userId,
      type: ProgressEventType.FLASHCARDS_REVIEWED,
      createdAt: {
        gte: new Date(reviewedAt.getTime() - 2 * 24 * 60 * 60 * 1000),
      },
    },
    orderBy: {
      createdAt: "desc",
    },
    take: 3,
    select: {
      id: true,
      metadata: true,
      createdAt: true,
    },
  });

  const todaysEvent = candidates.find(
    (candidate) => getZonedDayKey(candidate.createdAt, input.timeZone) === dayKey,
  );

  if (!todaysEvent) {
    return writer.progressEvent.create({
      data: {
        type: ProgressEventType.FLASHCARDS_REVIEWED,
        userId: input.userId,
        metadata: { cardsReviewed: 1 },
      },
    });
  }

  const cardsReviewed =
    (readProgressEventMetadata(todaysEvent.metadata).cardsReviewed ?? 0) + 1;

  return writer.progressEvent.update({
    where: {
      id: todaysEvent.id,
    },
    data: {
      metadata: { cardsReviewed },
    },
  });
}

export function readProgressEventMetadata(value: unknown): ProgressEventMetadata {
  if (!value || Array.isArray(value) || typeof value !== "object") {
    return {};
  }

  const metadata = value as Record<string, unknown>;

  return {
    regenerated:
      typeof metadata.regenerated === "boolean" ? metadata.regenerated : undefined,
    correctAnswers:
      typeof metadata.correctAnswers === "number"
        ? metadata.correctAnswers
        : undefined,
    totalQuestions:
      typeof metadata.totalQuestions === "number"
        ? metadata.totalQuestions
        : undefined,
    cardsReviewed:
      typeof metadata.cardsReviewed === "number"
        ? metadata.cardsReviewed
        : undefined,
    collectionName:
      typeof metadata.collectionName === "string"
        ? metadata.collectionName
        : undefined,
  };
}
