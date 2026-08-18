"use client";

import { useState } from "react";
import { Button } from "@/app/_components/ui/button";

type FlashcardQuestion = {
  id: string;
  prompt: string;
  choices: string[];
  correctChoice: number;
  explanation: string;
  position: number;
};

// A question paired with the order its choices are shown in. `choiceOrder`
// maps display position -> stored choice index, so the answer key stays in
// stored-index space: `selectedChoice`, `answers`, and the submitted FormData
// all hold stored indices, which is what the server scores against.
type DeckEntry = {
  question: FlashcardQuestion;
  choiceOrder: number[];
};

function shuffleArray<T>(items: T[]) {
  const result = [...items];

  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [result[index], result[swapIndex]] = [result[swapIndex], result[index]];
  }

  return result;
}

function buildDeck(questions: FlashcardQuestion[], shuffle: boolean): DeckEntry[] {
  const ordered = shuffle ? shuffleArray(questions) : questions;

  return ordered.map((question) => {
    const identityOrder = question.choices.map((_, index) => index);

    return {
      question,
      choiceOrder: shuffle ? shuffleArray(identityOrder) : identityOrder,
    };
  });
}

type FlashcardQuizRunnerProps = {
  quizSetId: string;
  questions: FlashcardQuestion[];
  showCorrectAnswer: boolean;
  shuffle: boolean;
  formAction: (payload: FormData) => void;
  pending: boolean;
  submitError?: string;
  onExit: () => void;
};

export function FlashcardQuizRunner({
  quizSetId,
  questions,
  showCorrectAnswer,
  shuffle,
  formAction,
  pending,
  submitError,
  onExit,
}: FlashcardQuizRunnerProps) {
  // Shuffled once when the runner mounts, which only happens after the user
  // starts the quiz — so the random order is never part of a server render
  // and cannot cause a hydration mismatch.
  const [deck] = useState(() => buildDeck(questions, shuffle));
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [selectedChoice, setSelectedChoice] = useState<number | null>(null);
  const [checked, setChecked] = useState(false);

  const { question, choiceOrder } = deck[currentIndex];
  const total = deck.length;
  const isLast = currentIndex === total - 1;
  const isCorrect = checked && selectedChoice === question.correctChoice;

  function handleCheck() {
    if (selectedChoice === null) {
      return;
    }

    setAnswers((previous) => ({ ...previous, [question.id]: selectedChoice }));
    setChecked(true);
  }

  function handleNext() {
    if (!isLast) {
      setCurrentIndex((previous) => previous + 1);
      setSelectedChoice(null);
      setChecked(false);
      return;
    }

    const formData = new FormData();
    formData.set("quizSetId", quizSetId);

    for (const entry of questions) {
      const answer = entry.id === question.id ? selectedChoice : answers[entry.id];

      if (answer !== null && answer !== undefined) {
        formData.set(`answer-${entry.id}`, String(answer));
      }
    }

    formAction(formData);
  }

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm font-semibold text-foreground">
          Question {currentIndex + 1} of {total}
        </p>
        <button
          type="button"
          onClick={onExit}
          className="text-sm font-semibold text-muted hover:text-foreground"
        >
          Change quiz mode
        </button>
      </div>

      <div className="h-1.5 overflow-hidden rounded-full bg-surface">
        <div
          className="h-full rounded-full bg-primary transition-[width]"
          style={{ width: `${((currentIndex + (checked ? 1 : 0)) / total) * 100}%` }}
        />
      </div>

      {submitError ? (
        <div className="rounded-2xl border border-error/15 bg-error/10 px-4 py-3 text-sm text-error">
          {submitError}
        </div>
      ) : null}

      <div className="rounded-[28px] border border-border bg-background/70 p-6">
        {/* With shuffle on, the stored position would jump around and only
            confuse — the "Question N of M" counter above already tracks
            progress through the shuffled deck. */}
        {!shuffle ? (
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
            Question {question.position + 1}
          </p>
        ) : null}
        <p
          className={[
            "text-xl leading-8 text-foreground",
            shuffle ? "" : "mt-4",
          ].join(" ")}
        >
          {question.prompt}
        </p>

        <div className="mt-5 grid gap-3">
          {choiceOrder.map((index) => {
            const choice = question.choices[index];
            const isSelected = selectedChoice === index;
            const isCorrectChoice = question.correctChoice === index;

            // Before checking: only the user's tentative pick is highlighted.
            // After checking: reveal styling depends on showCorrectAnswer —
            // with it on, the correct choice is always shown; with it off,
            // only the user's own pick is colored so the answer key stays hidden.
            let toneClassName = "border-border bg-surface text-muted hover:border-primary/20 hover:bg-surface-strong/80";

            if (!checked && isSelected) {
              toneClassName = "border-primary/30 bg-primary/10 text-foreground";
            } else if (checked && showCorrectAnswer && isCorrectChoice) {
              toneClassName = "border-success/15 bg-success/10 text-foreground";
            } else if (checked && isSelected) {
              toneClassName = isCorrect
                ? "border-success/15 bg-success/10 text-foreground"
                : "border-error/15 bg-error/10 text-foreground";
            }

            return (
              <button
                key={`${question.id}-${index}`}
                type="button"
                disabled={checked}
                onClick={() => setSelectedChoice(index)}
                className={[
                  "rounded-[22px] border px-4 py-4 text-left text-sm leading-7 transition disabled:cursor-default",
                  toneClassName,
                ].join(" ")}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="font-semibold text-foreground">{choice}</span>
                  {checked && showCorrectAnswer && isCorrectChoice ? (
                    <span className="text-xs font-semibold uppercase tracking-[0.16em] text-success">
                      Correct answer
                    </span>
                  ) : null}
                  {checked && isSelected && !isCorrectChoice ? (
                    <span className="text-xs font-semibold uppercase tracking-[0.16em] text-error">
                      Your answer
                    </span>
                  ) : null}
                </div>
              </button>
            );
          })}
        </div>

        {checked ? (
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <span
              className={[
                "rounded-full border px-3 py-1 text-xs font-semibold uppercase tracking-[0.16em]",
                isCorrect
                  ? "border-success/15 bg-success/10 text-success"
                  : "border-error/15 bg-error/10 text-error",
              ].join(" ")}
            >
              {isCorrect ? "Correct" : "Needs review"}
            </span>
          </div>
        ) : null}

        {checked && showCorrectAnswer ? (
          <div className="mt-5 rounded-[22px] border border-border bg-surface px-4 py-4">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
              Explanation
            </p>
            <p className="mt-3 text-sm leading-7 text-foreground">
              {question.explanation}
            </p>
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap gap-3">
        {!checked ? (
          <Button
            type="button"
            size="lg"
            disabled={selectedChoice === null}
            onClick={handleCheck}
          >
            Check answer
          </Button>
        ) : (
          <Button type="button" size="lg" disabled={pending} onClick={handleNext}>
            {pending
              ? "Submitting quiz..."
              : isLast
                ? "Finish quiz"
                : "Next question"}
          </Button>
        )}
      </div>
    </div>
  );
}
