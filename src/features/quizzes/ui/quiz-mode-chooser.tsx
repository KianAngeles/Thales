"use client";

import { useState, type ReactNode } from "react";
import { Button } from "@/src/ui/button";
import { Segmented } from "@/src/ui/segmented";
import { ArrowRightIcon, CardsIcon, ListIcon } from "@/src/ui/icons";
import {
  resolveQuizLength,
  type QuizDefaults,
  type QuizMode,
} from "@/src/features/settings/domain/defaults";

export type { QuizMode };

// Offered lengths, narrowed to those that actually shorten this quiz.
const lengthOptions = [5, 10, 20];

const modeOptions: Array<{
  id: QuizMode;
  label: string;
  description: string;
  Icon: typeof ListIcon;
}> = [
  {
    id: "standard",
    label: "Standard quiz",
    description: "All questions on one page, submitted together.",
    Icon: ListIcon,
  },
  {
    id: "flashcard",
    label: "Flashcard quiz",
    description: "One question at a time — check each answer before moving on.",
    Icon: CardsIcon,
  },
];

const yesNoOptions = [
  { value: true, label: "Yes" },
  { value: false, label: "No" },
];

/** One setting: what it is and what it does on the left, its control on the right. */
function SettingRow({
  title,
  description,
  control,
}: {
  title: string;
  description: string;
  control: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border px-6 py-5 last:border-b-0">
      <div className="max-w-md">
        <p className="text-sm font-semibold text-foreground">{title}</p>
        <p className="mt-1.5 text-sm leading-6 text-muted">{description}</p>
      </div>
      {control}
    </div>
  );
}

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
  // Reveal, shuffle and length are all properties of answering one question at
  // a time. A standard run puts everything on one page and is graded on
  // submit, so none of them has anything to act on — which is why the mockup
  // showing all three in both modes is not followed here.
  const perQuestionSettings = mode === "flashcard";

  const summary = [
    perQuestionSettings ? "One at a time" : "All on one page",
    isShortRun
      ? `${questionCount} questions, practice only`
      : `${totalQuestions} questions, scored`,
    perQuestionSettings ? (shuffle ? "shuffled" : "in order") : null,
    perQuestionSettings
      ? showCorrectAnswer
        ? "answers shown"
        : "answers hidden"
      : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="overflow-hidden rounded-[28px] border border-border bg-surface shadow-[var(--shadow-soft)]">
      <div className="border-b border-border px-6 py-5">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
          Quiz mode
        </p>
        <div
          role="radiogroup"
          aria-label="Quiz mode"
          className="mt-4 grid gap-3 sm:grid-cols-2"
        >
          {modeOptions.map((option) => {
            const selected = mode === option.id;

            return (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={selected}
                tabIndex={selected ? 0 : -1}
                onClick={() => setMode(option.id)}
                className={[
                  "rounded-[22px] border px-5 py-4 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  selected
                    ? "border-primary/45 bg-primary/10 text-primary"
                    : "border-border bg-background/60 text-foreground hover:border-primary/20",
                ].join(" ")}
              >
                <span className="flex items-center gap-2 text-sm font-semibold">
                  <option.Icon className="size-4 shrink-0" />
                  {option.label}
                </span>
                <span className="mt-2 block text-sm leading-6 opacity-80">
                  {option.description}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {perQuestionSettings ? (
        <div>
          <SettingRow
            title="Show correct answer after answering?"
            description="Yes shows the correct choice and explanation right after you check each answer. No only tells you whether you were right or wrong."
            control={
              <Segmented
                label="Show correct answer after answering"
                options={yesNoOptions}
                value={showCorrectAnswer}
                onChange={setShowCorrectAnswer}
              />
            }
          />
          <SettingRow
            title="Shuffle questions and answers?"
            description="Yes reorders the questions and the answer choices for this attempt, so retaking the quiz tests the material instead of the order."
            control={
              <Segmented
                label="Shuffle questions and answers"
                options={yesNoOptions}
                value={shuffle}
                onChange={setShuffle}
              />
            }
          />
          {availableLengths.length > 0 ? (
            <SettingRow
              title="How many questions?"
              description="A shorter run is for practice — it is not scored and is kept out of your attempt history, so your saved scores stay comparable."
              control={
                <Segmented
                  label="How many questions"
                  options={[...availableLengths, totalQuestions].map((length) => ({
                    value: length,
                    label:
                      length === totalQuestions
                        ? `All ${totalQuestions}`
                        : String(length),
                  }))}
                  value={questionCount}
                  onChange={setQuestionCount}
                />
              }
            />
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-4 border-t border-border bg-background/50 px-6 py-5">
        <Button
          type="button"
          size="lg"
          onClick={() => onStart(mode, showCorrectAnswer, shuffle, questionCount)}
        >
          {isShortRun && perQuestionSettings
            ? `Start ${questionCount}-question practice`
            : "Start quiz"}
          <ArrowRightIcon className="size-4" />
        </Button>
        <p className="text-sm text-muted">{summary}</p>
      </div>
    </div>
  );
}
