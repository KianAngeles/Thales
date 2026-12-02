"use client";

import type { KeyboardEvent } from "react";
import { Button } from "@/src/ui/button";
import { canSubmitAll, countAnswered } from "@/src/features/quizzes/domain/session";
import type { DeckEntry } from "@/src/features/quizzes/ui/flashcard-quiz-runner";

const LETTERS = ["A", "B", "C", "D", "E", "F"];

/**
 * Every question on one scrolling page, answered in any order, submitted
 * together from a bar that stays at the bottom. Submit stays off until every
 * question has an answer: the server scores complete attempts only.
 */
export function QuizAllQuestions({
  deck,
  answers,
  onAnswer,
  sourceLabel,
  pending,
  submitError,
  practice,
  onSubmit,
}: {
  deck: DeckEntry[];
  answers: Record<string, number>;
  onAnswer: (questionId: string, choice: number) => void;
  sourceLabel?: string;
  pending: boolean;
  submitError?: string;
  /** A short run: graded here and shown, never saved. */
  practice: boolean;
  onSubmit: () => void;
}) {
  const ids = deck.map((entry) => entry.question.id);
  const answered = countAnswered(ids, answers);
  const ready = canSubmitAll(ids, answers);

  function onGroupKeyDown(event: KeyboardEvent<HTMLDivElement>, entry: DeckEntry) {
    if (event.metaKey || event.ctrlKey || event.altKey) {
      return;
    }

    const radios = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button[role="radio"]'));
    const current = radios.indexOf(event.target as HTMLButtonElement);
    const step =
      event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : event.key === "ArrowUp" || event.key === "ArrowLeft" ? -1 : 0;

    if (current === -1 || step === 0) {
      return;
    }

    event.preventDefault();
    const next = (current + step + radios.length) % radios.length;
    radios[next].focus();
    onAnswer(entry.question.id, entry.choiceOrder[next]);
  }

  return (
    <div className="mx-auto flex w-full max-w-[720px] flex-col gap-7">
      {submitError ? <p className="rounded-panel border border-warning/45 px-4 py-3 text-warning">{submitError}</p> : null}

      {deck.map((entry, index) => {
        const { question, choiceOrder } = entry;
        const picked = answers[question.id];
        const headingId = `all-question-${question.id}`;

        return (
          <section key={question.id} aria-labelledby={headingId} className="flex flex-col gap-3 border-b border-border pb-7">
            <div className="flex flex-wrap items-center gap-x-2.5 text-meta text-faint">
              <span className="font-mono">Question {index + 1}</span>
              {sourceLabel ? <span>· From {sourceLabel}</span> : null}
              <span className="ml-auto">{picked === undefined ? "Not answered" : "Answered"}</span>
            </div>
            <h2 id={headingId} className="text-[18px] leading-snug font-medium tracking-[-0.01em]">
              {question.prompt}
            </h2>
            <div
              role="radiogroup"
              aria-labelledby={headingId}
              onKeyDown={(event) => onGroupKeyDown(event, entry)}
              className="grid gap-2 sm:grid-cols-2"
            >
              {choiceOrder.map((choiceIndex, displayIndex) => {
                const selected = picked === choiceIndex;

                return (
                  <button
                    key={choiceIndex}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    tabIndex={selected || (picked === undefined && displayIndex === 0) ? 0 : -1}
                    onClick={() => onAnswer(question.id, choiceIndex)}
                    className={[
                      "flex min-h-12 w-full items-center gap-3 rounded-panel px-3.5 py-2.5 text-left text-[13.5px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none",
                      selected
                        ? "border-[1.5px] border-faint bg-surface-2"
                        : "border border-border-strong hover:border-border-stronger hover:bg-surface",
                    ].join(" ")}
                  >
                    <span
                      aria-hidden="true"
                      className={[
                        "flex size-[26px] shrink-0 items-center justify-center rounded-row font-mono text-meta",
                        selected ? "bg-primary text-on-primary" : "border border-border-stronger text-muted",
                      ].join(" ")}
                    >
                      {LETTERS[displayIndex] ?? displayIndex + 1}
                    </span>
                    <span className="flex-1">{question.choices[choiceIndex]}</span>
                  </button>
                );
              })}
            </div>
          </section>
        );
      })}

      <div className="sticky bottom-0 -mx-1 flex flex-wrap items-center gap-3 bg-background px-1 pt-3.5 pb-[18px]">
        <span className="text-meta text-faint" aria-live="polite">
          {ready
            ? `All ${ids.length} answered. You can still change answers before submitting.`
            : `${answered} of ${ids.length} answered`}
        </span>
        <Button type="button" size="lg" className="ml-auto" disabled={!ready || pending} onClick={onSubmit}>
          {pending ? "Submitting quiz…" : practice ? "See results" : "Submit quiz"}
        </Button>
      </div>
    </div>
  );
}
