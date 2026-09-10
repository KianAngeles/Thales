"use client";

import type { KeyboardEvent, ReactNode } from "react";
import { Badge } from "@/src/ui/badge";
import { Kbd } from "@/src/ui/kbd";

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

  function handleChoiceKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) {
      return;
    }

    const target = event.target;
    const currentChoice =
      target instanceof Element
        ? target.closest<HTMLButtonElement>('button[role="radio"]')
        : null;

    if (!currentChoice || !event.currentTarget.contains(currentChoice)) {
      return;
    }

    const choices = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>(
        'button[role="radio"]:not(:disabled)',
      ),
    );
    const currentIndex = choices.indexOf(currentChoice);

    if (currentIndex === -1 || choices.length === 0) {
      return;
    }

    let nextIndex: number | null = null;

    if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = choices.length - 1;
    } else if (event.key === "ArrowDown" || event.key === "ArrowRight") {
      nextIndex = (currentIndex + 1) % choices.length;
    } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
      nextIndex = (currentIndex - 1 + choices.length) % choices.length;
    } else if (showChoiceKeys) {
      const digit = Number(event.key);

      if (Number.isInteger(digit) && digit >= 1 && digit <= choices.length) {
        nextIndex = digit - 1;
      }
    }

    if (nextIndex === null) {
      return;
    }

    const nextChoice = choices[nextIndex];
    const choiceIndex = Number(nextChoice.dataset.choiceIndex);

    event.preventDefault();
    nextChoice.focus();

    if (Number.isInteger(choiceIndex)) {
      onSelect(choiceIndex);
    }
  }

  return (
    <div className="rounded-[28px] border border-border bg-surface p-8 shadow-[var(--shadow-soft-strong)]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
          {label ?? "Multiple choice"}
        </p>
        {meta}
      </div>

      <p className="mt-4 text-wrap-balance font-serif text-2xl leading-snug text-foreground sm:text-[27px]">
        {question.prompt}
      </p>

      {/* Single-select from a list of options is a radiogroup; as plain buttons
          a screen reader announced unrelated controls and never said which was
          chosen. */}
      <div
        role="radiogroup"
        aria-label={question.prompt}
        onKeyDown={handleChoiceKeyDown}
        className="mt-6 grid gap-2.5"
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
            "border-border bg-background/60 hover:border-primary/35 hover:bg-primary/5";

          if (!checked && isSelected) {
            toneClassName = "border-primary/45 bg-primary/10";
          } else if (checked && showCorrectAnswer && isCorrectChoice) {
            toneClassName = "border-success/45 bg-success/10";
          } else if (checked && isSelected) {
            toneClassName = isCorrect
              ? "border-success/45 bg-success/10"
              : "border-error/45 bg-error/10";
          } else if (checked) {
            toneClassName = "border-border bg-background/60 opacity-60";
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
              data-choice-index={index}
              disabled={checked}
              onClick={() => onSelect(index)}
              className={[
                "flex w-full items-center gap-3.5 rounded-[18px] border px-5 py-4 text-left transition disabled:cursor-default",
                toneClassName,
              ].join(" ")}
            >
              {showChoiceKeys ? (
                <Kbd
                  aria-hidden
                  className={isSelected ? "text-primary" : undefined}
                >
                  {displayIndex + 1}
                </Kbd>
              ) : null}
              <span className="flex-1 text-[15px] font-medium leading-6 text-foreground">
                {choice}
              </span>
              {checked && showCorrectAnswer && isCorrectChoice ? (
                <span className="shrink-0 text-xs font-semibold uppercase tracking-[0.14em] text-success">
                  Correct answer
                </span>
              ) : null}
              {checked && isSelected && !isCorrectChoice ? (
                <span className="shrink-0 text-xs font-semibold uppercase tracking-[0.14em] text-error">
                  Your answer
                </span>
              ) : null}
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
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <Badge size="sm" tone={isCorrect ? "success" : "error"}>
            {isCorrect ? "Correct" : "Needs review"}
          </Badge>
          {afterVerdict ? (
            <>
              <span aria-hidden className="h-5 w-px bg-border" />
              {afterVerdict}
            </>
          ) : null}
        </div>
      ) : null}

      {checked && showCorrectAnswer ? (
        <div className="mt-5 rounded-[18px] border border-border bg-background/60 px-5 py-4">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
            Explanation
          </p>
          <p className="mt-2.5 text-sm leading-7 text-foreground">
            {question.explanation}
          </p>
          {afterExplanation}
        </div>
      ) : null}
    </div>
  );
}
