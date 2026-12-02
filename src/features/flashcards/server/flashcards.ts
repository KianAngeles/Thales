import "server-only";

import { cache } from "react";
import { prisma } from "@/src/lib/db/client";
import { getOptionalOnboardedAppUser } from "@/src/server/auth/session";
import { NO_LIMIT } from "@/src/features/settings/domain/defaults";
import { readPreferences } from "@/src/features/settings/server/read";
import { getZonedDayKey, resolveTimeZone } from "@/src/lib/time/zone";

const flashcardCardSelect = {
  id: true,
  prompt: true,
  answer: true,
  position: true,
  editedAt: true,
  // Enough scheduling state for the library to say where a deck stands —
  // what is due now, and how much of it has actually stuck. Reading it here
  // rather than counting per deck keeps this at one query.
  dueAt: true,
  intervalDays: true,
  lastReviewedAt: true,
} as const;

const flashcardSetSelect = {
  id: true,
  title: true,
  model: true,
  generationCount: true,
  createdAt: true,
  updatedAt: true,
  documentId: true,
  document: {
    select: {
      id: true,
      title: true,
      updatedAt: true,
    },
  },
  cards: {
    orderBy: {
      position: "asc",
    },
    select: flashcardCardSelect,
  },
} as const;

/**
 * Every card this user owns, for the settings row that offers to reset them.
 *
 * A count rather than a boolean, because the confirmation has to say what it
 * is about to touch. "Reset all cards" over 400 cards and over 4 are not the
 * same decision.
 */
export const getFlashcardCountForCurrentUser = cache(async () => {
  const appUser = await getOptionalOnboardedAppUser();

  if (!appUser) {
    return 0;
  }

  return prisma.flashcard.count({
    where: {
      flashcardSet: {
        userId: appUser.id,
      },
    },
  });
});

const FLASHCARD_LIBRARY_PAGE_SIZE = 50;

export const listFlashcardSetPageForCurrentUser = cache(async (
  cursor?: string,
  requestedSetId?: string,
) => {
  // Signed-out visitors browse this surface read-only, so it returns
  // empty rather than redirecting.
  const appUser = await getOptionalOnboardedAppUser();

  if (!appUser) {
    return { items: [], nextCursor: null };
  }

  const sets = await prisma.flashcardSet.findMany({
    where: {
      userId: appUser.id,
    },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: FLASHCARD_LIBRARY_PAGE_SIZE + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    select: flashcardSetSelect,
  });

  const hasMore = sets.length > FLASHCARD_LIBRARY_PAGE_SIZE;
  let items = sets.slice(0, FLASHCARD_LIBRARY_PAGE_SIZE);

  if (requestedSetId && !items.some((set) => set.id === requestedSetId)) {
    const requested = await prisma.flashcardSet.findFirst({
      where: { id: requestedSetId, userId: appUser.id },
      select: flashcardSetSelect,
    });

    if (requested) {
      items = [requested, ...items];
    }
  }

  return { items, nextCursor: hasMore ? items.at(-1)?.id ?? null : null };
});

export const listFlashcardSetsForCurrentUser = cache(
  async () => (await listFlashcardSetPageForCurrentUser()).items,
);

// --- The daily queue ------------------------------------------------------
//
// Two preferences shape it. `dailyReviewTarget` caps the whole queue, and
// `newCardsPerDay` caps how much of it may be material the user has never seen.
// Both are read on the server, because a cap enforced in the browser is a cap
// a reload removes.

/**
 * A ceiling for the user who asked for no ceiling.
 *
 * "No limit" means "stop cutting me off at twenty", not "put every card I own
 * on one page". Set well above the largest offered target so that choosing no
 * limit is never *smaller* than choosing 50, which is what a bare fallback to
 * the old take of 40 would have done.
 */
const MAX_REVIEW_QUEUE = 200;

const TWO_DAYS_MS = 2 * 24 * 60 * 60 * 1000;

type ReviewQueueViewer = NonNullable<
  Awaited<ReturnType<typeof getOptionalOnboardedAppUser>>
>;

function dueFlashcardsWhere(userId: string) {
  return {
    dueAt: {
      lte: new Date(),
    },
    flashcardSet: {
      userId,
    },
  };
}

/**
 * How many cards this user may study today, and how many of those may be new.
 *
 * A card is new when it has never been reviewed at all — `lastReviewedAt`,
 * not `firstReviewedAt`, because a card studied before that column existed has
 * no first review recorded and is emphatically not new.
 */
async function resolveReviewQueuePlan(appUser: ReviewQueueViewer) {
  const preferences = await readPreferences(appUser.id);
  const target =
    preferences.dailyReviewTarget === NO_LIMIT
      ? MAX_REVIEW_QUEUE
      : preferences.dailyReviewTarget;

  if (preferences.newCardsPerDay === NO_LIMIT) {
    return { target, newAllowance: target };
  }

  const now = new Date();
  const timeZone = resolveTimeZone(appUser.timeZone);

  // Looking back two days covers today's introductions whatever the zone
  // offset is, and is cheaper and less fragile than converting local midnight
  // into a UTC instant — the same trick recordFlashcardReviewActivity uses to
  // find today's progress event.
  const recentlyIntroduced = await prisma.flashcard.findMany({
    where: {
      firstReviewedAt: {
        gte: new Date(now.getTime() - TWO_DAYS_MS),
      },
      flashcardSet: {
        userId: appUser.id,
      },
    },
    select: {
      firstReviewedAt: true,
    },
  });

  const today = getZonedDayKey(now, timeZone);
  const introducedToday = recentlyIntroduced.filter(
    (card) =>
      card.firstReviewedAt !== null &&
      getZonedDayKey(card.firstReviewedAt, timeZone) === today,
  ).length;

  return {
    target,
    // Spent, not reset: finishing today's new cards and reloading is what a
    // per-queue cap would have handed a second batch to.
    newAllowance: Math.max(0, preferences.newCardsPerDay - introducedToday),
  };
}

export const getDueFlashcardCountForCurrentUser = cache(async () => {
  // Signed-out visitors browse this surface read-only, so it returns
  // empty rather than redirecting.
  const appUser = await getOptionalOnboardedAppUser();

  if (!appUser) {
    return 0;
  }

  // Counted through the same caps the queue is built with, rather than as a
  // bare count of due rows. A banner offering 137 cards that opens a queue of
  // 20 is not a rounding error, it is the banner lying about the setting.
  const [{ target, newAllowance }, dueReviews, dueNew] = await Promise.all([
    resolveReviewQueuePlan(appUser),
    prisma.flashcard.count({
      where: {
        ...dueFlashcardsWhere(appUser.id),
        lastReviewedAt: { not: null },
      },
    }),
    prisma.flashcard.count({
      where: {
        ...dueFlashcardsWhere(appUser.id),
        lastReviewedAt: null,
      },
    }),
  ]);

  return Math.min(target, dueReviews + Math.min(dueNew, newAllowance));
});

const dueFlashcardSelect = {
  id: true,
  prompt: true,
  answer: true,
  flashcardSetId: true,
  // The review screen previews what each rating would do to this card's
  // schedule, which means it needs the schedule it is starting from.
  intervalDays: true,
  easeFactor: true,
  repetitions: true,
  // The review page's "This card" block: when it was last seen, and who made
  // it (the model that wrote the deck, or the student for a hand-made one).
  lastReviewedAt: true,
  flashcardSet: {
    select: {
      model: true,
      // The deck's own title, because a hand-written deck has no document to
      // name and the review screen still has to say where the card came from.
      title: true,
      document: {
        select: {
          id: true,
          title: true,
        },
      },
    },
  },
} as const;

export const listDueFlashcardsForCurrentUser = cache(async () => {
  // Signed-out visitors browse this surface read-only, so it returns
  // empty rather than redirecting.
  const appUser = await getOptionalOnboardedAppUser();

  if (!appUser) {
    return [];
  }

  const { target, newAllowance } = await resolveReviewQueuePlan(appUser);

  // Two queries rather than one, because the caps are not the same cap: due
  // reviews fill the queue first and new cards only take what is left over.
  // A single ordered query would let a pile of new cards crowd out material
  // the schedule has actually asked for today.
  const reviews = await prisma.flashcard.findMany({
    where: {
      ...dueFlashcardsWhere(appUser.id),
      lastReviewedAt: { not: null },
    },
    orderBy: {
      dueAt: "asc",
    },
    take: target,
    select: dueFlashcardSelect,
  });

  const newCardSlots = Math.min(newAllowance, target - reviews.length);

  if (newCardSlots <= 0) {
    return reviews;
  }

  const newCards = await prisma.flashcard.findMany({
    where: {
      ...dueFlashcardsWhere(appUser.id),
      lastReviewedAt: null,
    },
    orderBy: {
      dueAt: "asc",
    },
    take: newCardSlots,
    select: dueFlashcardSelect,
  });

  return [...reviews, ...newCards];
});

/**
 * Due cards the caps are holding back today.
 *
 * The empty review queue has two very different meanings now. One is "you are
 * finished" and the other is "you are finished *for today*", and an empty
 * state that cannot tell them apart would tell a user with sixty waiting cards
 * that everything is scheduled for later.
 */
export const getHeldBackFlashcardCountForCurrentUser = cache(async () => {
  const appUser = await getOptionalOnboardedAppUser();

  if (!appUser) {
    return 0;
  }

  const [queued, due] = await Promise.all([
    getDueFlashcardCountForCurrentUser(),
    prisma.flashcard.count({
      where: dueFlashcardsWhere(appUser.id),
    }),
  ]);

  return Math.max(0, due - queued);
});

export type DueFlashcard = Awaited<
  ReturnType<typeof listDueFlashcardsForCurrentUser>
>[number];

export type FlashcardSetSnapshot = Awaited<
  ReturnType<typeof listFlashcardSetsForCurrentUser>
>[number];

export function getFlashcardNotice(notice?: string) {
  switch (notice) {
    case "flashcards-generated":
      return {
        tone: "success" as const,
        message: "Flashcards generated and saved to this document.",
      };
    case "flashcards-regenerated":
      return {
        tone: "success" as const,
        message: "Flashcards regenerated and saved.",
      };
    default:
      return undefined;
  }
}
