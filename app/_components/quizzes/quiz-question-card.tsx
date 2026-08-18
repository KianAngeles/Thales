"use client";

import type { ReactNode } from "react";

// The one-question-at-a-time card, shared by the flashcard quiz mode and the
// weak-spot drill so practising a question you keep missing looks exactly
// like meeting it in the quiz itself.

const kbdClassName =
  "inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-lg border border-border bg-background/70 px-1.5 font-mono text-xs font-semibold text-muted";

export type QuizQuestionCardQuestion = {
  id: string;
  prompt: string;
  choices: string[];
  correctChoice: number;
  explanation: string;
};

type QuizQuestionCardProps = {
  question: QuizQuestionCardQuestion;
  /** Kicker above the prompt. Callers number questions differently. Omitted
   *  when the caller shuffles, where a stored position would only mislead. */
  label?: string;
  selectedChoice: number | null;
  checked: boolean;
  /** When false the verdict still shows, but the key stays hidden. */
  showCorrectAnswer: boolean;
  onSelect: (choiceIndex: number) => void;
  /** Extra detail under the kicker, e.g. how often this one is missed. */
  meta?: ReactNode;
  /** Display position → stored choice index. Defaults to stored order. The
   *  answer key stays in stored-index space: `selectedChoice` and everything
   *  the caller submits hold stored indices, which is what the server scores. */
  choiceOrder?: number[];
  /** Numbers each choice, for callers that bind digit keys to them. */
  showChoiceKeys?: boolean;
  /** Rendered beside the verdict badge, e.g. a confidence control. */
  afterVerdict?: ReactNode;
  /** Rendered under the explanation, e.g. an "ask about this" action. */
  afterExplanation?: ReactNode;
};

export function QuizQuestionCard({
  question,
  label,
  selectedChoice,
  checked,
  showCorrectAnswer,
  onSelect,
  meta,
  choiceOrder,
  showChoiceKeys = false,
  afterVerdict,
  afterExplanation,
}: QuizQuestionCardProps) {
  const isCorrect = checked && selectedChoice === question.correctChoice;
  const order = choiceOrder ?? question.choices.map((_, index) => index);
  const hasHeader = Boolean(label) || Boolean(meta);

  return (
    <div className="rounded-[28px] border border-border bg-background/70 p-6">
      {hasHeader ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          {label ? (
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
              {label}
            </p>
          ) : null}
          {meta}
        </div>
      ) : null}
      <p
        className={[
          "text-xl leading-8 text-foreground",
          hasHeader ? "mt-4" : "",
        ].join(" ")}
      >
        {question.prompt}
      </p>

      {/* Single-select from a list of options is a radiogroup; as plain buttons
          a screen reader announced unrelated controls and never said which was
          chosen. */}
      <div
        role="radiogroup"
        aria-label={question.prompt}
        className="mt-5 grid gap-3"
      >
        {order.map((index, displayIndex) => {
          const choice = question.choices[index];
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
              role="radio"
              aria-checked={isSelected}
              // Roving tabindex: Tab reaches the group once, arrows move within
              // it. With nothing picked yet the first option is the way in.
              tabIndex={
                isSelected || (selectedChoice === null && displayIndex === 0)
                  ? 0
                  : -1
              }
              data-quiz-choice=""
              disabled={checked}
              onClick={() => onSelect(index)}
              className={[
                "rounded-[22px] border px-4 py-4 text-left text-sm leading-7 transition disabled:cursor-default",
                toneClassName,
              ].join(" ")}
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="flex items-center gap-3">
                  {showChoiceKeys ? (
                    <span aria-hidden className={kbdClassName}>
                      {displayIndex + 1}
                    </span>
                  ) : null}
                  <span className="font-semibold text-foreground">{choice}</span>
                </span>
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

      {/* The verdict is otherwise carried by colour and a badge that appears
          silently, so it is announced. */}
      <div role="status" aria-live="polite" className="sr-only">
        {checked
          ? `${isCorrect ? "Correct" : "Incorrect"}. ${
              showCorrectAnswer
                ? `The correct answer is ${question.choices[question.correctChoice]}. ${question.explanation}`
                : ""
            }`
          : ""}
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
          {afterVerdict}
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
          {afterExplanation}
        </div>
      ) : null}
    </div>
  );
}
