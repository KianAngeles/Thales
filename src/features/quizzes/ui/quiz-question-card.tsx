"use client";

import type { KeyboardEvent, ReactNode } from "react";

const CHOICE_LETTERS = ["A", "B", "C", "D", "E", "F"];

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
  /** Letters each choice A–D, for callers that bind keys to them. */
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
      // 1 to 4, or A to D as the options are lettered.
      const digit = Number(event.key);
      const letter = event.key.length === 1 ? CHOICE_LETTERS.indexOf(event.key.toUpperCase()) : -1;

      if (Number.isInteger(digit) && digit >= 1 && digit <= choices.length) {
        nextIndex = digit - 1;
      } else if (letter !== -1 && letter < choices.length) {
        nextIndex = letter;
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
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-meta text-faint">
        <span className="font-mono">{label ?? "Multiple choice"}</span>
        {meta}
      </div>

      <h2 className="text-[20px] leading-snug font-medium tracking-[-0.015em] text-foreground sm:text-[24px]">
        {question.prompt}
      </h2>

      {/* Single-select from a list of options is a radiogroup; as plain buttons
          a screen reader announced unrelated controls and never said which was
          chosen. */}
      <div
        role="radiogroup"
        aria-label={question.prompt}
        onKeyDown={handleChoiceKeyDown}
        className="flex flex-col gap-2"
      >
        {order.map((index, displayIndex) => {
          const choice = question.choices[index];
          const isSelected = selectedChoice === index;
          const isCorrectChoice = question.correctChoice === index;
          // Before checking only the pick is marked. After, the correct
          // option is marked when answers are shown, and a wrong pick is
          // amber either way; with answers hidden the key stays hidden.
          const markCorrect = checked && showCorrectAnswer && isCorrectChoice;
          const markWrong = checked && isSelected && !isCorrectChoice;
          const markRight = checked && isSelected && isCorrectChoice;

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
                "flex min-h-[52px] w-full items-center gap-3.5 rounded-panel px-4 py-3 text-left text-reading transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default motion-reduce:transition-none",
                markCorrect || markRight
                  ? "border-[1.5px] border-foreground bg-surface-2"
                  : markWrong
                    ? "border-[1.5px] border-warning/60"
                    : !checked && isSelected
                      ? "border-[1.5px] border-faint bg-surface-2"
                      : checked
                        ? "border border-border-strong opacity-60"
                        : "border border-border-strong hover:border-border-stronger hover:bg-surface",
              ].join(" ")}
            >
              {showChoiceKeys ? (
                <span
                  aria-hidden="true"
                  className={[
                    "flex size-[26px] shrink-0 items-center justify-center rounded-row font-mono text-meta",
                    markCorrect || markRight || (!checked && isSelected)
                      ? "bg-primary text-on-primary"
                      : markWrong
                        ? "border border-warning/60 text-warning"
                        : "border border-border-stronger text-muted",
                  ].join(" ")}
                >
                  {CHOICE_LETTERS[displayIndex] ?? displayIndex + 1}
                </span>
              ) : null}
              <span className="flex-1 text-foreground">{choice}</span>
              {markCorrect ? (
                <span className="shrink-0 text-meta font-medium text-foreground">Correct answer</span>
              ) : null}
              {markWrong ? (
                <span className="shrink-0 text-meta font-medium text-warning">Your answer</span>
              ) : null}
            </button>
          );
        })}
      </div>

      {/* The verdict is otherwise carried by colour and a box that appears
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
        <div
          className={[
            "flex flex-col gap-1 rounded-panel border bg-surface px-4 py-3.5",
            isCorrect ? "border-border-stronger" : "border-warning/35",
          ].join(" ")}
        >
          <span className={["font-semibold", isCorrect ? "text-foreground" : "text-warning"].join(" ")}>
            {isCorrect ? "Correct" : "Not quite"}
          </span>
          {showCorrectAnswer ? (
            <span className="leading-relaxed text-body">{question.explanation}</span>
          ) : (
            <span className="text-meta text-faint">The answer and explanation are on the results screen.</span>
          )}
          {showCorrectAnswer ? afterExplanation : null}
          {afterVerdict ? <div className="pt-2">{afterVerdict}</div> : null}
        </div>
      ) : null}
    </div>
  );
}
