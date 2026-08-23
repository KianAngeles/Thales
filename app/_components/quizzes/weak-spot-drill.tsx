"use client";

import { useState } from "react";
import Link from "next/link";
import { QuizQuestionCard } from "@/app/_components/quizzes/quiz-question-card";
import { Button } from "@/app/_components/ui/button";
import { ProgressBar } from "@/app/_components/ui/usage-meter";
import type { WeakSpotQuestion } from "@/app/_lib/weak-spots";

// Practice over the questions you are currently getting wrong.
//
// Deliberately not saved as a QuizAttempt: these questions can span several
// quizzes, and a 3-question run scored against a 20-question set would post a
// bogus 100% onto that quiz's score trend and its activity feed. So this
// re-answers the questions and then points at the quizzes to retake for real.

type WeakSpotDrillProps = {
  sourceLabel: string;
  questions: WeakSpotQuestion[];
  /** Where to retake the quiz these came from, so the loop can close. */
  retakeHref: string;
  onExit: () => void;
};

export function WeakSpotDrill({
  sourceLabel,
  questions,
  retakeHref,
  onExit,
}: WeakSpotDrillProps) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [selectedChoice, setSelectedChoice] = useState<number | null>(null);
  const [checked, setChecked] = useState(false);
  const [correctCount, setCorrectCount] = useState(0);
  const [finished, setFinished] = useState(false);

  const question = questions[currentIndex];
  const total = questions.length;
  const isLast = currentIndex === total - 1;

  function handleCheck() {
    if (selectedChoice === null) {
      return;
    }

    if (selectedChoice === question.correctChoice) {
      setCorrectCount((previous) => previous + 1);
    }

    setChecked(true);
  }

  function handleNext() {
    if (isLast) {
      setFinished(true);
      return;
    }

    setCurrentIndex((previous) => previous + 1);
    setSelectedChoice(null);
    setChecked(false);
  }

  if (finished) {
    return (
      <div className="rounded-[28px] border border-success/15 bg-success/10 p-8 text-center">
        <p className="font-serif text-3xl text-foreground">Practice complete</p>
        <p className="mt-3 text-sm leading-7 text-muted">
          {correctCount} of {total} correct this time.
        </p>
        <p className="mx-auto mt-2 max-w-md text-sm leading-7 text-muted">
          Practice runs are not scored. Retake the quiz itself to update your
          weak spots.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <Link
            href={retakeHref}
            className="inline-flex h-11 items-center justify-center rounded-full border border-primary bg-primary px-5 text-sm font-semibold text-white hover:bg-primary-strong"
          >
            Retake {sourceLabel}
          </Link>
          <button
            type="button"
            onClick={onExit}
            className="inline-flex h-11 items-center justify-center rounded-full border border-border bg-surface px-5 text-sm font-semibold text-foreground hover:bg-surface-strong"
          >
            Back to weak spots
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm font-semibold text-foreground">
          Question {currentIndex + 1} of {total}
          <span className="ml-2 font-normal text-muted">· {sourceLabel}</span>
        </p>
        <button
          type="button"
          onClick={onExit}
          className="text-sm font-semibold text-muted hover:text-foreground"
        >
          Stop practising
        </button>
      </div>

      <ProgressBar
        percent={((currentIndex + (checked ? 1 : 0)) / total) * 100}
        label="Drill progress"
        valueText={`${currentIndex + (checked ? 1 : 0)} of ${total} answered`}
        trackClassName="bg-surface"
        className="transition-[width]"
      />

      <QuizQuestionCard
        question={question}
        // Position numbers collide across quizzes, so the drill counts its own
        // sequence instead of showing the question's place in its quiz.
        label={`Practice ${currentIndex + 1}`}
        selectedChoice={selectedChoice}
        checked={checked}
        showCorrectAnswer
        onSelect={setSelectedChoice}
        meta={
          question.timesMissed > 1 ? (
            <span className="rounded-full border border-warning/30 bg-warning/10 px-3 py-1 text-xs font-semibold uppercase tracking-[0.16em] text-warning">
              Missed {question.timesMissed} of {question.timesAsked}
            </span>
          ) : null
        }
      />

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
          <Button type="button" size="lg" onClick={handleNext}>
            {isLast ? "Finish practice" : "Next question"}
          </Button>
        )}
      </div>
    </div>
  );
}
