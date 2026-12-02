"use client";

import { useState, type ReactNode } from "react";
import { Button } from "@/src/ui/button";
import { Segmented } from "@/src/ui/segmented";
import {
  resolveQuizLength,
  type QuizDefaults,
  type QuizMode,
} from "@/src/features/settings/domain/defaults";
import { layoutFromMode, QUIZ_LAYOUT_LABELS, type QuizLayout } from "@/src/features/quizzes/domain/session";
import type { QuizSessionOptions } from "@/src/features/quizzes/ui/quiz-session";

export type { QuizMode };

const lengthOptions = [5, 10, 20];

const yesNoOptions = [
  { value: true, label: "Yes" },
  { value: false, label: "No" },
];

/** Turns the saved Settings into this quiz's starting options. */
export function optionsFromDefaults(defaults: QuizDefaults, totalQuestions: number): QuizSessionOptions {
  return {
    layout: layoutFromMode(defaults.mode),
    showCorrectAnswer: defaults.revealAnswers,
    shuffle: defaults.shuffle,
    questionCount: resolveQuizLength(defaults.length, totalQuestions),
  };
}

function SettingRow({ title, description, control }: { title: string; description: string; control: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border px-4 py-3.5 first:border-t-0">
      <div className="max-w-md">
        <p className="font-medium text-foreground">{title}</p>
        <p className="text-meta text-faint">{description}</p>
      </div>
      {control}
    </div>
  );
}

/**
 * How this one quiz will run: layout, length, shuffle and whether answers
 * are revealed as you go. Seeded from Settings and not written back: a change
 * here is a decision about this quiz, and the lasting answer lives in
 * Settings.
 */
export function QuizModeChooser({
  totalQuestions,
  defaults,
  onStart,
}: {
  totalQuestions: number;
  defaults: QuizDefaults;
  onStart: (options: QuizSessionOptions) => void;
}) {
  const [options, setOptions] = useState(() => optionsFromDefaults(defaults, totalQuestions));
  const availableLengths = lengthOptions.filter((length) => length < totalQuestions);
  const shortRun = options.questionCount < totalQuestions;
  const set = <K extends keyof QuizSessionOptions>(key: K, value: QuizSessionOptions[K]) =>
    setOptions((current) => ({ ...current, [key]: value }));

  return (
    <div className="overflow-hidden rounded-panel border border-border">
      <SettingRow
        title="Layout"
        description="One question at a time with each answer checked, or every question on one page."
        control={
          <Segmented
            label="Layout"
            options={(["one", "all"] as QuizLayout[]).map((layout) => ({ value: layout, label: QUIZ_LAYOUT_LABELS[layout] }))}
            value={options.layout}
            onChange={(value) => set("layout", value)}
          />
        }
      />
      {availableLengths.length > 0 ? (
        <SettingRow
          title="How many questions"
          description="A shorter run is practice: it is not scored or saved, so your attempts stay comparable."
          control={
            <Segmented
              label="How many questions"
              options={[...availableLengths, totalQuestions].map((length) => ({
                value: length,
                label: length === totalQuestions ? `All ${totalQuestions}` : String(length),
              }))}
              value={options.questionCount}
              onChange={(value) => set("questionCount", value)}
            />
          }
        />
      ) : null}
      <SettingRow
        title="Shuffle questions and answers"
        description="A new order each time, so a retake tests the material and not the order."
        control={
          <Segmented label="Shuffle questions and answers" options={yesNoOptions} value={options.shuffle} onChange={(value) => set("shuffle", value)} />
        }
      />
      <SettingRow
        title="Reveal answers as you go"
        description={
          options.layout === "one"
            ? "Yes shows the correct answer and explanation after each check. No only says right or wrong, and saves the explanations for the results."
            : "Applies to One at a time. All questions shows every answer on the results screen."
        }
        control={
          <Segmented
            label="Reveal answers as you go"
            options={yesNoOptions}
            value={options.showCorrectAnswer}
            onChange={(value) => set("showCorrectAnswer", value)}
          />
        }
      />
      <div className="flex flex-wrap items-center gap-3 border-t border-border bg-surface px-4 py-3.5">
        <Button type="button" onClick={() => onStart(options)}>
          {shortRun ? `Start ${options.questionCount}-question practice` : "Start quiz"}
        </Button>
        <p className="text-meta text-faint">
          {QUIZ_LAYOUT_LABELS[options.layout]} ·{" "}
          {shortRun ? `${options.questionCount} questions, practice only` : `${totalQuestions} questions, scored`}
        </p>
      </div>
    </div>
  );
}
