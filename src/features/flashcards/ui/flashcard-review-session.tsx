"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type SVGProps } from "react";
import { buttonVariants } from "@/src/ui/button";
import { submitFlashcardReviewAction } from "@/src/features/flashcards/actions/flashcards";
import { scheduleNextReview, type ReviewRating } from "@/src/features/flashcards/domain/spaced-repetition";
import { RATING_ORDER, reviewKeyAction } from "@/src/features/flashcards/domain/review-keys";
import type { DueFlashcard } from "@/src/features/flashcards/domain/types";

const RATING_LABELS: Record<ReviewRating, string> = {
  again: "Again",
  hard: "Hard",
  good: "Good",
  easy: "Easy",
};

// One square per card, shaded by how it went. Again is an outline rather
// than a fill: it is the miss, and the shape says so without a colour.
const RATING_SQUARE: Record<ReviewRating, string> = {
  easy: "bg-foreground",
  good: "bg-muted",
  hard: "bg-disabled",
  again: "border-[1.5px] border-faint",
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** "today", "1 day", "6 days", "2 months": how far out a rating pushes a card. */
function describeInterval(days: number) {
  if (days <= 0) {
    return "Today";
  }

  if (days === 1) {
    return "Tomorrow";
  }

  if (days < 30) {
    return `${days} days`;
  }

  const months = Math.round(days / 30);

  return months === 1 ? "1 month" : `${months} months`;
}

function describeLastSeen(lastReviewedAt: Date | string | null, now: number) {
  if (!lastReviewedAt) {
    return "Never";
  }

  const days = Math.floor((now - new Date(lastReviewedAt).getTime()) / DAY_MS);

  return days <= 0 ? "Today" : days === 1 ? "Yesterday" : `${days} days ago`;
}

function formatClock(ms: number) {
  const seconds = Math.floor(ms / 1000);

  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

function CloseIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" {...props}>
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}

function TimerIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" {...props}>
      <circle cx="12" cy="13" r="8" />
      <path d="M12 9v4l2 2M9 2h6" />
    </svg>
  );
}

function PencilIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
      <path d="M4 20h4L19 9l-4-4L4 16z" />
    </svg>
  );
}

function Key({ children }: { children: string }) {
  return <span className="rounded-[4px] border border-border-strong px-1.5 font-mono">{children}</span>;
}

type Result = { cardId: string; rating: ReviewRating };

/**
 * Today's review queue in focus mode: no sidebar, one card, the four ratings,
 * and a panel with how the session is going.
 *
 * The keyboard belongs to this page and nothing else. Keys are read by the
 * session's own element, which takes focus when it opens and gets it back
 * whenever a card change drops focus to the page, so Space, 1 to 4 and Esc
 * work without the mouse, while a key typed anywhere outside the session
 * never rates a card.
 */
export function FlashcardReviewSession({ cards }: { cards: DueFlashcard[] }) {
  const router = useRouter();
  const rootRef = useRef<HTMLDivElement>(null);
  const [queue, setQueue] = useState(cards);
  const [results, setResults] = useState<Result[]>([]);
  const [revealed, setRevealed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [paused, setPaused] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  // Read once, so "last seen" does not change under the reader mid-session.
  const [openedAt] = useState(() => Date.now());

  const total = cards.length;
  const active = queue[0] ?? null;
  const finished = active === null;
  const deckIds = new Set(cards.map((card) => card.flashcardSetId));

  useEffect(() => {
    if (paused || finished) {
      return;
    }

    const started = Date.now() - elapsed;
    const timer = window.setInterval(() => setElapsed(Date.now() - started), 1000);

    return () => window.clearInterval(timer);
    // `elapsed` is read once to resume from where the clock stopped.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paused, finished]);

  // Focus starts on the session, and comes back to it whenever the button
  // that had it is replaced (Show answer becomes the ratings, a rating
  // becomes the next card), so the shortcuts keep working.
  useLayoutEffect(() => {
    const root = rootRef.current;

    if (root && (!document.activeElement || document.activeElement === document.body)) {
      root.focus({ preventScroll: true });
    }
  });

  function rate(rating: ReviewRating) {
    if (!active || submitting || paused) {
      return;
    }

    setSubmitting(true);
    // Optimistic: the card leaves the queue at once rather than waiting on
    // the round trip, so rating a run of cards feels instant.
    const cardId = active.id;
    setQueue((current) => current.filter((card) => card.id !== cardId));
    setResults((current) => [...current, { cardId, rating }]);
    setRevealed(false);

    submitFlashcardReviewAction(cardId, rating)
      .catch(() => {
        // The card already left the local queue; a failed write means it is
        // due again on the next real page load, not an interrupted session.
      })
      .finally(() => setSubmitting(false));
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement;
    const action = reviewKeyAction(
      {
        key: event.key,
        metaKey: event.metaKey,
        ctrlKey: event.ctrlKey,
        altKey: event.altKey,
        targetTag: target.tagName,
        targetEditable: target.isContentEditable,
      },
      revealed,
    );

    if (!action) {
      return;
    }

    if (action.type === "end") {
      event.preventDefault();
      router.push("/study");
      return;
    }

    if (paused || finished) {
      return;
    }

    event.preventDefault();

    if (action.type === "reveal") {
      setRevealed(true);
    } else {
      rate(action.rating);
    }
  }

  const againCount = results.filter((result) => result.rating === "again").length;
  const remembered = results.length ? Math.round(((results.length - againCount) / results.length) * 100) : null;
  const remaining = new Map<string, { title: string; count: number }>();

  for (const card of queue) {
    const entry = remaining.get(card.flashcardSetId) ?? { title: card.flashcardSet.title, count: 0 };
    entry.count += 1;
    remaining.set(card.flashcardSetId, entry);
  }

  const stats = [
    { label: "Reviewed", value: String(results.length) },
    { label: "Remembered", value: remembered === null ? "—" : `${remembered}%` },
    { label: "Again", value: String(againCount) },
  ];

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      role="region"
      aria-label="Flashcard review"
      onKeyDown={onKeyDown}
      className="fixed inset-0 z-30 flex flex-col overflow-y-auto bg-background text-foreground focus:outline-none"
    >
      <header className="sticky top-0 z-10 flex min-h-14 flex-wrap items-center gap-x-3.5 gap-y-2 border-b border-border bg-background px-4 py-2.5 sm:px-5">
        <Link
          href="/study"
          aria-label="End review and go back to Study"
          className="flex size-8 shrink-0 items-center justify-center rounded-control text-muted hover:bg-surface-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <CloseIcon className="size-4" />
        </Link>
        <div className="flex min-w-0 flex-col">
          <span className="font-medium">Today&apos;s review</span>
          <span className="text-meta text-faint">
            {total} {total === 1 ? "card" : "cards"} from {deckIds.size} {deckIds.size === 1 ? "deck" : "decks"}
          </span>
        </div>
        <div className="order-last flex w-full items-center gap-3 sm:order-none sm:mx-auto sm:w-auto sm:max-w-[360px] sm:flex-1">
          <div
            role="progressbar"
            aria-label="Review progress"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={results.length}
            className="h-1 flex-1 overflow-hidden rounded-[2px] bg-border-strong"
          >
            <div className="h-full bg-foreground" style={{ width: `${total ? (results.length / total) * 100 : 0}%` }} />
          </div>
          <span className="font-mono text-meta text-muted">
            {results.length} / {total}
          </span>
        </div>
        <span className="ml-auto flex items-center gap-1.5 font-mono text-meta text-muted sm:ml-0">
          <TimerIcon className="size-[13px]" />
          <span aria-label={`Time spent ${formatClock(elapsed)}`}>{formatClock(elapsed)}</span>
        </span>
        {!finished ? (
          <button
            type="button"
            onClick={() => setPaused((value) => !value)}
            aria-pressed={paused}
            className={buttonVariants({ variant: "secondary", size: "sm", className: "h-[30px] px-3 text-meta" })}
          >
            {paused ? "Resume" : "Pause"}
          </button>
        ) : null}
      </header>

      <div className="grid flex-1 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="flex flex-col items-center justify-center gap-5 px-4 py-6 sm:px-8">
          {finished ? (
            <div className="flex w-full max-w-[520px] flex-col items-center gap-3 rounded-card border border-border-strong bg-surface px-8 py-10 text-center">
              <p className="text-title font-semibold">Session complete</p>
              <p className="text-muted">
                {results.length} {results.length === 1 ? "card" : "cards"} reviewed
                {remembered !== null ? `, ${remembered}% remembered` : ""}. The next cards come due as their intervals pass.
              </p>
              <Link href="/study" className={buttonVariants({ className: "mt-2" })}>
                Back to Study
              </Link>
            </div>
          ) : paused ? (
            <div className="flex w-full max-w-[680px] flex-col items-center gap-3 rounded-card border border-border-strong bg-surface px-8 py-16 text-center">
              <p className="text-title font-semibold">Paused</p>
              <p className="text-muted">The card is hidden and the clock is stopped.</p>
              <button type="button" onClick={() => setPaused(false)} className={buttonVariants({ className: "mt-2" })}>
                Resume
              </button>
            </div>
          ) : active ? (
            <>
              <article
                aria-label={`Card ${results.length + 1} of ${total}`}
                className="flex min-h-[320px] w-full max-w-[680px] flex-col gap-5 rounded-card border border-border-strong bg-surface px-6 py-6 sm:min-h-[360px] sm:px-9 sm:pt-7 sm:pb-8"
              >
                <div className="flex items-center gap-2">
                  <span className="flex h-[22px] max-w-[60%] items-center truncate rounded-full border border-border-strong px-2 text-label text-muted">
                    {active.flashcardSet.title}
                  </span>
                  <span className="font-mono text-label text-faint">
                    Card {results.length + 1} of {total}
                  </span>
                  {/* Editing lives on the deck page; there is no flagging yet,
                      so no flag button. */}
                  <Link
                    href={`/flashcards?set=${encodeURIComponent(active.flashcardSetId)}&view=edit`}
                    aria-label="Edit this card's deck"
                    className="ml-auto flex size-7 items-center justify-center rounded-row text-faint hover:bg-surface-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <PencilIcon className="size-3.5" />
                  </Link>
                </div>
                <div className="flex flex-col gap-1.5">
                  <span className="text-label text-faint">Question</span>
                  <p className="text-[22px] leading-snug font-medium tracking-[-0.015em] sm:text-[26px]">{active.prompt}</p>
                </div>
                {revealed ? (
                  <div className="flex flex-col gap-2 border-t border-border-strong pt-[18px]">
                    <span className="text-label text-faint">Answer</span>
                    <p role="status" aria-live="polite" className="text-[16px] leading-relaxed text-body">
                      {active.answer}
                    </p>
                    <p className="pt-1 text-meta text-faint">
                      {active.flashcardSet.document ? (
                        <>
                          From your{" "}
                          <Link href={`/documents/${active.flashcardSet.document.id}`} className="text-foreground hover:underline">
                            {active.flashcardSet.document.title}
                          </Link>{" "}
                          document
                        </>
                      ) : (
                        <>
                          From your <span className="text-foreground">{active.flashcardSet.title}</span> deck
                        </>
                      )}
                    </p>
                  </div>
                ) : (
                  <p className="mt-auto border-t border-dashed border-border-strong pt-4 text-meta text-faint">
                    Say the answer out loud or in your head, then reveal it.
                  </p>
                )}
              </article>

              {revealed ? (
                <div role="group" aria-label="How well did you remember it?" className="grid w-full max-w-[680px] grid-cols-2 gap-2 sm:grid-cols-4">
                  {RATING_ORDER.map((rating, index) => {
                    // From the same function the server writes with, so the
                    // promise on the button is the schedule it produces.
                    const next = scheduleNextReview(
                      { intervalDays: active.intervalDays, easeFactor: active.easeFactor, repetitions: active.repetitions },
                      rating,
                    );
                    const primary = rating === "good";

                    return (
                      <button
                        key={rating}
                        type="button"
                        disabled={submitting}
                        onClick={() => rate(rating)}
                        className={[
                          "flex h-[60px] flex-col items-center justify-center gap-[3px] rounded-panel text-ui transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 motion-reduce:transition-none",
                          primary
                            ? "bg-primary text-on-primary hover:bg-primary-strong"
                            : "border border-border-strong text-foreground hover:border-border-stronger hover:bg-surface",
                        ].join(" ")}
                      >
                        <span className="flex items-center gap-1.5">
                          <span
                            aria-hidden="true"
                            className={[
                              "rounded-[4px] border px-1 font-mono text-[10px]",
                              primary ? "border-on-primary/50" : "border-border-stronger",
                            ].join(" ")}
                          >
                            {index + 1}
                          </span>
                          <span className="font-medium">{RATING_LABELS[rating]}</span>
                        </span>
                        <span className={["font-mono text-label", primary ? "text-on-primary/75" : "text-faint"].join(" ")}>
                          {describeInterval(next.intervalDays)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setRevealed(true)}
                  className={buttonVariants({ size: "lg", className: "h-11 min-w-[220px] text-reading" })}
                >
                  Show answer
                </button>
              )}

              <p className="hidden flex-wrap justify-center gap-4 text-label text-faint sm:flex">
                <span>
                  <Key>Space</Key> show answer
                </span>
                <span>
                  <Key>1–4</Key> rate
                </span>
                <span>
                  <Key>Esc</Key> end review
                </span>
              </p>
            </>
          ) : null}
        </div>

        <aside
          aria-label="Session details"
          className="flex flex-col gap-[22px] border-t border-border px-5 py-5 lg:border-t-0 lg:border-l"
        >
          <section aria-labelledby="review-session" className="flex flex-col gap-3">
            <h2 id="review-session" className="text-meta font-medium text-faint">
              This session
            </h2>
            {/* No time per card: review timing is not recorded. */}
            <dl className="grid grid-cols-3 gap-px overflow-hidden rounded-panel border border-border bg-border">
              {stats.map((stat) => (
                <div key={stat.label} className="flex flex-col-reverse bg-background px-3 py-2.5">
                  <dt className="text-label text-faint">{stat.label}</dt>
                  <dd className="font-mono text-[18px]">{stat.value}</dd>
                </div>
              ))}
            </dl>
            <div className="flex flex-col gap-2">
              <div
                role="img"
                aria-label={`${results.length} of ${total} cards reviewed${
                  results.length ? `: ${results.map((result) => RATING_LABELS[result.rating]).join(", ")}` : ""
                }`}
                className="grid grid-cols-10 gap-1"
              >
                {Array.from({ length: total }, (_, index) => {
                  const result = results[index];

                  return (
                    <span
                      key={index}
                      className={[
                        "h-[18px] rounded-[4px]",
                        result
                          ? RATING_SQUARE[result.rating]
                          : index === results.length && !finished
                            ? "border border-dashed border-disabled"
                            : "bg-active",
                      ].join(" ")}
                    />
                  );
                })}
              </div>
              <ul className="flex flex-wrap gap-2.5 text-label text-faint" aria-label="Legend">
                {(["easy", "good", "hard", "again"] as const).map((rating) => (
                  <li key={rating} className="flex items-center gap-1">
                    <span aria-hidden="true" className={`size-2 rounded-[2px] ${RATING_SQUARE[rating]}`} />
                    {RATING_LABELS[rating]}
                  </li>
                ))}
              </ul>
            </div>
          </section>

          {active ? (
            <section aria-labelledby="review-card" className="flex flex-col gap-2 border-t border-border pt-[18px]">
              <h2 id="review-card" className="mb-1 text-meta font-medium text-faint">
                This card
              </h2>
              <dl className="flex flex-col gap-2">
                {[
                  { label: "Deck", value: active.flashcardSet.title, mono: false },
                  // SM-2 keeps a run of successful reviews, reset by Again;
                  // it is not a lifetime count, so it is named for what it is.
                  { label: "Recalled in a row", value: String(active.repetitions), mono: true },
                  { label: "Last seen", value: describeLastSeen(active.lastReviewedAt, openedAt), mono: true },
                  { label: "Made by", value: active.flashcardSet.model ?? "You", mono: true },
                ].map((row) => (
                  <div key={row.label} className="flex justify-between gap-3">
                    <dt className="shrink-0 text-faint">{row.label}</dt>
                    <dd className={["min-w-0 truncate text-right", row.mono ? "font-mono text-meta" : ""].join(" ")}>{row.value}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ) : null}

          {remaining.size > 0 ? (
            <section aria-labelledby="review-remaining" className="flex flex-col gap-2 border-t border-border pt-[18px]">
              <h2 id="review-remaining" className="mb-1 text-meta font-medium text-faint">
                Still to come
              </h2>
              <ul className="flex flex-col gap-2">
                {[...remaining.entries()].map(([id, entry]) => (
                  <li key={id} className="flex justify-between gap-3">
                    <span className="min-w-0 truncate">{entry.title}</span>
                    <span className="font-mono text-muted">{entry.count}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
