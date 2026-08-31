// How well a deck has stuck.
//
// The schedule already knows this — a card the algorithm has pushed weeks out
// is one it is confident about — but nothing had ever named the buckets, so a
// deck could only be described by how many cards were in it. These are the
// three states the library and the deck editor report.
//
// Pure and client-safe, like spaced-repetition.ts beside it.

/**
 * The interval at which a card counts as learned.
 *
 * 21 days is the conventional SM-2 "mature" threshold: past three weeks the
 * algorithm has been right about this card several times running. Nothing in
 * this app had an opinion before, so it takes the conventional one — and puts
 * it here, once, where retuning it is a one-line change.
 */
export const MASTERED_INTERVAL_DAYS = 21;

export type CardMaturity = "new" | "learning" | "mastered";

type ScheduledCard = {
  dueAt: Date | string;
  intervalDays: number;
  lastReviewedAt: Date | string | null;
};

export function getCardMaturity(card: ScheduledCard): CardMaturity {
  // Never seen. Not the same as "seen and forgotten", which is what a plain
  // interval check would fold it into: a brand-new card also has interval 0.
  if (card.lastReviewedAt === null) {
    return "new";
  }

  return card.intervalDays >= MASTERED_INTERVAL_DAYS ? "mastered" : "learning";
}

export function isCardDue(card: ScheduledCard, now: Date = new Date()) {
  const dueAt =
    typeof card.dueAt === "string" ? new Date(card.dueAt) : card.dueAt;

  return dueAt.getTime() <= now.getTime();
}

export type DeckSummary = {
  total: number;
  due: number;
  mastered: number;
  learning: number;
  new: number;
  /** Percentages of the deck, for the two-tone mastery bar. */
  masteredPercent: number;
  learningPercent: number;
};

export function summarizeDeck(
  cards: ScheduledCard[],
  now: Date = new Date(),
): DeckSummary {
  let mastered = 0;
  let learning = 0;
  let fresh = 0;
  let due = 0;

  for (const card of cards) {
    switch (getCardMaturity(card)) {
      case "mastered":
        mastered += 1;
        break;
      case "learning":
        learning += 1;
        break;
      default:
        fresh += 1;
    }

    if (isCardDue(card, now)) {
      due += 1;
    }
  }

  const total = cards.length;

  return {
    total,
    due,
    mastered,
    learning,
    new: fresh,
    masteredPercent: total === 0 ? 0 : Math.round((mastered / total) * 100),
    learningPercent: total === 0 ? 0 : Math.round((learning / total) * 100),
  };
}

/**
 * Totals across every deck. The library header reports these, and a deck the
 * user has never opened still counts toward them.
 */
export function summarizeDecks(
  decks: Array<{ cards: ScheduledCard[] }>,
  now: Date = new Date(),
) {
  const summaries = decks.map((deck) => summarizeDeck(deck.cards, now));

  return {
    deckCount: decks.length,
    total: summaries.reduce((sum, summary) => sum + summary.total, 0),
    due: summaries.reduce((sum, summary) => sum + summary.due, 0),
    mastered: summaries.reduce((sum, summary) => sum + summary.mastered, 0),
    learning: summaries.reduce((sum, summary) => sum + summary.learning, 0),
    new: summaries.reduce((sum, summary) => sum + summary.new, 0),
  };
}
