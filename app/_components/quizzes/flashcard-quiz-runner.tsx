"use client";

import { useState } from "react";
import { QuizQuestionCard } from "@/app/_components/quizzes/quiz-question-card";
import { Button } from "@/app/_components/ui/button";

type FlashcardQuestion = {
  id: string;
  prompt: string;
  choices: string[];
  correctChoice: number;
  explanation: string;
  position: number;
};

type FlashcardQuizRunnerProps = {
  quizSetId: string;
  questions: FlashcardQuestion[];
  showCorrectAnswer: boolean;
  formAction: (payload: FormData) => void;
  pending: boolean;
  submitError?: string;
  onExit: () => void;
};

export function FlashcardQuizRunner({
  quizSetId,
  questions,
  showCorrectAnswer,
  formAction,
  pending,
  submitError,
  onExit,
}: FlashcardQuizRunnerProps) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [selectedChoice, setSelectedChoice] = useState<number | null>(null);
  const [checked, setChecked] = useState(false);

  const question = questions[currentIndex];
  const total = questions.length;
  const isLast = currentIndex === total - 1;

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

      <QuizQuestionCard
        question={question}
        label={`Question ${question.position + 1}`}
        selectedChoice={selectedChoice}
        checked={checked}
        showCorrectAnswer={showCorrectAnswer}
        onSelect={setSelectedChoice}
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
