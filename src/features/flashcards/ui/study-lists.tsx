"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { buttonVariants } from "@/src/ui/button";

export type StudyDeckRow = {
  id: string;
  title: string;
  total: number;
  mastered: number;
  due: number;
};

export type StudyQuizRow = {
  id: string;
  title: string;
  /** "Collection quiz · 2 documents", "From API". */
  meta: string;
  bestScore: number | null;
  taken: boolean;
};

type Filter = "all" | "flashcards" | "quizzes";

/**
 * The decks and quizzes under Study's charts, side by side on a wide screen
 * and stacked on a narrow one, with All / Flashcards / Quizzes to show one.
 * Pagination for each list is rendered by the server and passed in.
 */
export function StudyLists({
  decks,
  quizzes,
  deckCount,
  quizCount,
  masteredLabel,
  deckFooter,
  quizFooter,
}: {
  decks: StudyDeckRow[];
  quizzes: StudyQuizRow[];
  /** All decks and quizzes the student has, for the filter labels. */
  deckCount: number;
  quizCount: number;
  masteredLabel: string;
  deckFooter?: ReactNode;
  quizFooter?: ReactNode;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const showDecks = filter !== "quizzes";
  const showQuizzes = filter !== "flashcards";

  const filters: Array<{ id: Filter; label: string }> = [
    { id: "all", label: "All" },
    { id: "flashcards", label: `Flashcards ${deckCount}` },
    { id: "quizzes", label: `Quizzes ${quizCount}` },
  ];

  const header = "flex items-baseline justify-between bg-surface px-4 py-3";
  const row = "border-t border-border px-4 py-3";
  const smallButton = buttonVariants({ variant: "secondary", size: "sm", className: "h-7 px-2.5 text-meta" });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-1.5">
        <div role="group" aria-label="Show" className="flex gap-1.5">
          {filters.map((entry) => (
            <button
              key={entry.id}
              type="button"
              aria-pressed={filter === entry.id}
              onClick={() => setFilter(entry.id)}
              className={[
                "h-7 rounded-full border px-2.5 text-meta transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none",
                filter === entry.id
                  ? "border-border-stronger bg-active font-medium text-foreground"
                  : "border-border text-muted hover:text-foreground",
              ].join(" ")}
            >
              {entry.label}
            </button>
          ))}
        </div>
        <span className="ml-auto text-meta text-faint">{masteredLabel}</span>
      </div>

      <div className={["grid items-start gap-4", showDecks && showQuizzes ? "lg:grid-cols-2" : ""].join(" ")}>
        {showDecks ? (
          <section aria-labelledby="study-decks" className="overflow-hidden rounded-panel border border-border">
            <div className={header}>
              <h2 id="study-decks" className="text-meta font-medium text-faint">
                Flashcard decks
              </h2>
              <span className="text-meta text-faint">Due</span>
            </div>
            {decks.length === 0 ? (
              <p className={`${row} text-muted`}>
                No decks yet. Generate one from a document in your Library, or write your own with New deck.
              </p>
            ) : (
              <ul>
                {decks.map((deck) => {
                  const percent = deck.total === 0 ? 0 : Math.round((deck.mastered / deck.total) * 100);

                  return (
                    <li key={deck.id} className={`grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3.5 ${row}`}>
                      <div className="flex min-w-0 flex-col gap-1.5">
                        <Link
                          href={`/flashcards?set=${encodeURIComponent(deck.id)}`}
                          className="truncate rounded-row font-medium text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:-my-3.5 pointer-coarse:py-3.5"
                        >
                          {deck.title}
                        </Link>
                        <div className="flex items-center gap-2">
                          <span
                            role="img"
                            aria-label={`${deck.mastered} of ${deck.total} cards mastered`}
                            className="block h-1 w-[120px] max-w-[40%] overflow-hidden rounded-[2px] bg-border-strong"
                          >
                            <span className="block h-full bg-foreground" style={{ width: `${percent}%` }} />
                          </span>
                          <span className="text-label text-faint">
                            {deck.mastered} of {deck.total} mastered
                          </span>
                        </div>
                      </div>
                      <span className="font-mono text-foreground">
                        {deck.due}
                        <span className="sr-only"> due</span>
                      </span>
                      <Link
                        href={`/flashcards?set=${encodeURIComponent(deck.id)}`}
                        aria-label={`Study ${deck.title}`}
                        className={smallButton}
                      >
                        Study
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
            {deckFooter}
          </section>
        ) : null}

        {showQuizzes ? (
          <section aria-labelledby="study-quizzes" className="overflow-hidden rounded-panel border border-border">
            <div className={header}>
              <h2 id="study-quizzes" className="text-meta font-medium text-faint">
                Quizzes
              </h2>
              <span className="text-meta text-faint">Best</span>
            </div>
            {quizzes.length === 0 ? (
              <p className={`${row} text-muted`}>
                No quizzes yet. Open a document and generate one, or make one across a whole collection in your Library.
              </p>
            ) : (
              <ul>
                {quizzes.map((quiz) => (
                  <li key={quiz.id} className={`grid grid-cols-[minmax(0,1fr)_56px_auto] items-center gap-3.5 ${row}`}>
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <Link
                        href={`/quizzes?set=${encodeURIComponent(quiz.id)}`}
                        className="truncate rounded-row font-medium text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:-my-3.5 pointer-coarse:py-3.5"
                      >
                        {quiz.title}
                      </Link>
                      <span className="truncate text-label text-faint">{quiz.meta}</span>
                    </div>
                    <span className="text-right font-mono text-foreground">
                      {quiz.bestScore !== null ? `${quiz.bestScore}%` : "—"}
                    </span>
                    <Link
                      href={`/quizzes?set=${encodeURIComponent(quiz.id)}&start=1`}
                      aria-label={`${quiz.taken ? "Retake" : "Take"} ${quiz.title}`}
                      className={smallButton}
                    >
                      {quiz.taken ? "Retake" : "Take"}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {quizFooter}
          </section>
        ) : null}
      </div>
    </div>
  );
}
