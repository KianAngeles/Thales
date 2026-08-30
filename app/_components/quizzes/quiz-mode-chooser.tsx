"use client";

import { useState } from "react";
import { Button } from "@/app/_components/ui/button";
import {
  resolveQuizLength,
  type QuizDefaults,
  type QuizMode,
} from "@/app/_lib/preferences/defaults";

export type { QuizMode };

type QuizModeChooserProps = {
  totalQuestions: number;
  /**
   * What the chooser opens with, from the user's settings.
   *
   * Seeded into state rather than read on every render: these are defaults,
   * not a controlled value. Changing something here is a decision about this
   * one quiz and is deliberately not written back — the durable answer lives
   * in Settings → Study & review.
   */
  defaults: QuizDefaults;
  onStart: (
    mode: QuizMode,
    showCorrectAnswer: boolean,
    shuffle: boolean,
    questionCount: number,
  ) => void;
};

// Offered lengths, narrowed to those that actually shorten this quiz.
const lengthOptions = [5, 10, 20];

const modeOptions: Array<{ id: QuizMode; label: string; description: string }> = [
  {
    id: "standard",
    label: "Standard quiz",
    description: "See every question at once and submit all your answers together.",
  },
  {
    id: "flashcard",
    label: "Flashcard quiz",
    description: "One question at a time — check each answer before moving on.",
  },
];

export function QuizModeChooser({
  totalQuestions,
  defaults,
  onStart,
}: QuizModeChooserProps) {
  const [mode, setMode] = useState<QuizMode>(defaults.mode);
  // Once a plain boolean. It used to be `boolean | null`, with a null that
  // disabled the start button until the question was answered — the only way
  // to ask something that had nowhere to be remembered. It has somewhere now,
  // so the answer arrives already given and the run starts on one click.
  const [showCorrectAnswer, setShowCorrectAnswer] = useState(
    defaults.revealAnswers,
  );
  const [shuffle, setShuffle] = useState(defaults.shuffle);
  // Clamped against this quiz: a stored 20 in front of a twelve-question quiz
  // is the whole quiz, and starting it as a short run would keep a full
  // attempt out of the score history for nothing.
  const [questionCount, setQuestionCount] = useState(() =>
    resolveQuizLength(defaults.length, totalQuestions),
  );

  const availableLengths = lengthOptions.filter(
    (length) => length < totalQuestions,
  );
  const isShortRun = questionCount < totalQuestions;

  return (
    <div className="rounded-[28px] border border-border bg-background/70 p-6">
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
        Quiz mode
      </p>

      <div
        role="tablist"
        aria-label="Quiz mode"
        className="mt-4 flex gap-1 rounded-full border border-border bg-surface p-1"
      >
        {modeOptions.map((option) => (
          <button
            key={option.id}
            type="button"
            role="tab"
            aria-selected={mode === option.id}
            onClick={() => setMode(option.id)}
            className={[
              "flex-1 rounded-full px-4 py-2.5 text-sm font-semibold transition",
              mode === option.id
                ? "bg-primary text-white shadow-[0_1px_3px_rgba(0,0,0,0.1)]"
                : "text-muted hover:text-foreground",
            ].join(" ")}
          >
            {option.label}
          </button>
        ))}
      </div>

      <p className="mt-3 text-sm leading-7 text-muted">
        {modeOptions.find((option) => option.id === mode)?.description}
      </p>

      {mode === "flashcard" ? (
        <div className="mt-5 rounded-[22px] border border-border bg-surface px-4 py-4">
          <p className="text-sm font-semibold text-foreground">
            Show correct answer after answering?
          </p>
          <p className="mt-1.5 text-sm leading-6 text-muted">
            Yes shows the correct choice and explanation right after you check each
            answer. No only tells you whether you were right or wrong.
          </p>

          <div
            role="tablist"
            aria-label="Show correct answer after answering"
            className="mt-4 flex gap-1 rounded-full border border-border bg-background/70 p-1"
          >
            {[
              { value: true, label: "Yes" },
              { value: false, label: "No" },
            ].map((option) => (
              <button
                key={String(option.value)}
                type="button"
                role="tab"
                aria-selected={showCorrectAnswer === option.value}
                onClick={() => setShowCorrectAnswer(option.value)}
                className={[
                  "flex-1 rounded-full px-4 py-2 text-sm font-semibold transition",
                  showCorrectAnswer === option.value
                    ? "bg-primary text-white shadow-[0_1px_3px_rgba(0,0,0,0.1)]"
                    : "text-muted hover:text-foreground",
                ].join(" ")}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {mode === "flashcard" ? (
        <div className="mt-3 rounded-[22px] border border-border bg-surface px-4 py-4">
          <p className="text-sm font-semibold text-foreground">
            Shuffle questions and answers?
          </p>
          <p className="mt-1.5 text-sm leading-6 text-muted">
            Yes reorders the questions and the answer choices for this attempt,
            so retaking the quiz tests the material instead of the order.
          </p>

          <div
            role="tablist"
            aria-label="Shuffle questions and answers"
            className="mt-4 flex gap-1 rounded-full border border-border bg-background/70 p-1"
          >
            {[
              { value: true, label: "Yes" },
              { value: false, label: "No" },
            ].map((option) => (
              <button
                key={String(option.value)}
                type="button"
                role="tab"
                aria-selected={shuffle === option.value}
                onClick={() => setShuffle(option.value)}
                className={[
                  "flex-1 rounded-full px-4 py-2 text-sm font-semibold transition",
                  shuffle === option.value
                    ? "bg-primary text-white shadow-[0_1px_3px_rgba(0,0,0,0.1)]"
                    : "text-muted hover:text-foreground",
                ].join(" ")}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {mode === "flashcard" && availableLengths.length > 0 ? (
        <div className="mt-3 rounded-[22px] border border-border bg-surface px-4 py-4">
          <p className="text-sm font-semibold text-foreground">How many questions?</p>
          <p className="mt-1.5 text-sm leading-6 text-muted">
            A shorter run is for practice — it is not scored and is kept out of
            your attempt history, so your saved scores stay comparable.
          </p>

          <div
            role="tablist"
            aria-label="How many questions"
            className="mt-4 flex gap-1 rounded-full border border-border bg-background/70 p-1"
          >
            {[...availableLengths, totalQuestions].map((length) => (
              <button
                key={length}
                type="button"
                role="tab"
                aria-selected={questionCount === length}
                onClick={() => setQuestionCount(length)}
                className={[
                  "flex-1 rounded-full px-4 py-2 text-sm font-semibold transition",
                  questionCount === length
                    ? "bg-primary text-white shadow-[0_1px_3px_rgba(0,0,0,0.1)]"
                    : "text-muted hover:text-foreground",
                ].join(" ")}
              >
                {length === totalQuestions ? `All ${totalQuestions}` : length}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <div className="mt-5">
        <Button
          type="button"
          size="lg"
          onClick={() => onStart(mode, showCorrectAnswer, shuffle, questionCount)}
        >
          {isShortRun && mode === "flashcard"
            ? `Start ${questionCount}-question practice`
            : "Start quiz"}
        </Button>
      </div>
    </div>
  );
}
