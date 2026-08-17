"use client";

import type { ReactNode } from "react";

// The one-question-at-a-time card, shared by the flashcard quiz mode and the
// weak-spot drill so practising a question you keep missing looks exactly
// like meeting it in the quiz itself.

export type QuizQuestionCardQuestion = {
  id: string;
  prompt: string;
  choices: string[];
  correctChoice: number;
  explanation: string;
};

type QuizQuestionCardProps = {
  question: QuizQuestionCardQuestion;
  /** Kicker above the prompt. Callers number questions differently. */
  label: string;
  selectedChoice: number | null;
  checked: boolean;
  /** When false the verdict still shows, but the key stays hidden. */
  showCorrectAnswer: boolean;
  onSelect: (choiceIndex: number) => void;
  /** Extra detail under the kicker, e.g. how often this one is missed. */
  meta?: ReactNode;
};

export function QuizQuestionCard({
  question,
  label,
  selectedChoice,
  checked,
  showCorrectAnswer,
  onSelect,
  meta,
}: QuizQuestionCardProps) {
  const isCorrect = checked && selectedChoice === question.correctChoice;

  return (
    <div className="rounded-[28px] border border-border bg-background/70 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
          {label}
        </p>
        {meta}
      </div>
      <p className="mt-4 text-xl leading-8 text-foreground">{question.prompt}</p>

      <div className="mt-5 grid gap-3">
        {question.choices.map((choice, index) => {
          const isSelected = selectedChoice === index;
          const isCorrectChoice = question.correctChoice === index;

          // Before checking: only the user's tentative pick is highlighted.
          // After checking: reveal styling depends on showCorrectAnswer —
          // with it on, the correct choice is always shown; with it off,
          // only the user's own pick is colored so the answer key stays hidden.
          let toneClassName =
            "border-border bg-surface text-muted hover:border-primary/20 hover:bg-surface-strong/80";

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
              onClick={() => onSelect(index)}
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
  );
}
