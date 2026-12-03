"use client";

import { useState } from "react";
import Link from "next/link";
import { QuizQuestionCard } from "@/src/features/quizzes/ui/quiz-question-card";
import { QuizFocusShell, QuizSegments } from "@/src/features/quizzes/ui/quiz-focus-shell";
import { Button, buttonVariants } from "@/src/ui/button";
import type { WeakSpotQuestion } from "@/src/features/quizzes/domain/types";

// Practice over the questions you are currently getting wrong.
//
// Deliberately not saved as a QuizAttempt: a 3-question run scored against a
// 20-question set would post a bogus 100% onto that quiz's score trend and
// its activity feed. So this re-answers the questions and then points at the
// quiz to retake for real.

type WeakSpotDrillProps = {
  sourceLabel: string;
  questions: WeakSpotQuestion[];
  /** Where to retake the quiz these came from, so the loop can close. */
  retakeHref: string;
  onExit: () => void;
};

/**
 * The drill in focus mode, laid out like a quiz's One at a time: the question,
 * its choices, the check, then the explanation. Closing goes back to the
 * weak spots list rather than out to Study.
 */
export function WeakSpotDrill({ sourceLabel, questions, retakeHref, onExit }: WeakSpotDrillProps) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [selectedChoice, setSelectedChoice] = useState<number | null>(null);
  const [checked, setChecked] = useState(false);
  const [results, setResults] = useState<boolean[]>([]);
  const [finished, setFinished] = useState(false);

  const question = questions[currentIndex];
  const total = questions.length;
  const isLast = currentIndex === total - 1;
  const correctCount = results.filter(Boolean).length;

  function handleCheck() {
    if (selectedChoice === null) {
      return;
    }

    setResults((current) => [...current, selectedChoice === question.correctChoice]);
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

  const shell = {
    title: "Questions you keep missing",
    subtitle: `${sourceLabel} · practice, not saved`,
    onClose: onExit,
    closeLabel: "Stop practising and go back to weak spots",
  };

  if (finished) {
    return (
      <QuizFocusShell {...shell}>
        <div className="mx-auto flex w-full max-w-[720px] flex-col gap-5">
          <div className="flex flex-col gap-1">
            <span className="text-meta text-faint">Practice complete</span>
            <div className="flex flex-wrap items-baseline gap-3">
              <span className="font-mono text-[56px] leading-none font-medium tracking-[-0.03em]">
                {correctCount} / {total}
              </span>
              <span className="text-[15px] text-muted">right this time</span>
            </div>
          </div>
          <p className="max-w-[560px] leading-6 text-muted">
            Practice runs are not scored. Retake the quiz itself to update what shows as missed.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Link href={retakeHref} className={buttonVariants()}>
              Retake {sourceLabel}
            </Link>
            <Button type="button" variant="secondary" onClick={onExit}>
              Back to weak spots
            </Button>
          </div>
        </div>
      </QuizFocusShell>
    );
  }

  return (
    <QuizFocusShell
      {...shell}
      progress={
        <QuizSegments
          states={questions.map((_, index) =>
            index < results.length
              ? results[index]
                ? "right"
                : "wrong"
              : index === currentIndex
                ? "current"
                : "todo",
          )}
          label="Practice progress"
          valueNow={results.length}
          text={`${currentIndex + 1} / ${total}`}
        />
      }
    >
      <div className="mx-auto flex w-full max-w-[680px] flex-1 flex-col justify-center gap-5">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-meta text-faint">
          <span className="font-mono">
            Question {currentIndex + 1} of {total}
          </span>
          <span>· From {sourceLabel}</span>
          <span className="ml-auto">
            Missed {question.timesMissed} of {question.timesAsked}
          </span>
        </div>

        <QuizQuestionCard
          question={question}
          selectedChoice={selectedChoice}
          checked={checked}
          showCorrectAnswer
          onSelect={setSelectedChoice}
        />

        <div className="flex items-center gap-3">
          <span className="text-meta text-faint">
            {checked ? "The answer and why are above." : "Pick an answer, then check it."}
          </span>
          {!checked ? (
            <Button
              type="button"
              size="lg"
              className="ml-auto"
              disabled={selectedChoice === null}
              onClick={handleCheck}
            >
              Check answer
            </Button>
          ) : (
            <Button type="button" size="lg" className="ml-auto" onClick={handleNext}>
              {isLast ? "Finish practice" : "Next question"}
            </Button>
          )}
        </div>
      </div>
    </QuizFocusShell>
  );
}
