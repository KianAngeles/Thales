"use client";

import { Button } from "@/src/ui/button";
import { Kbd } from "@/src/ui/kbd";
import { StatStrip } from "@/src/ui/stat-strip";
import { ClockIcon } from "@/src/ui/icons";
import { GenerationProvenance } from "@/src/features/documents/ui/generation-provenance";
import { QuizModeChooser, type QuizMode } from "@/src/features/quizzes/ui/quiz-mode-chooser";
import {
  QuizScoreChart,
  getDeltaLabel,
  getDeltaToneClassName,
  summarizeAttemptScores,
} from "@/src/features/quizzes/ui/quiz-score-trend";
import { getScoreTone, type ScoreTone } from "@/src/features/quizzes/domain/library";
import { clearQuizProgress, type SavedQuizProgress } from "@/src/features/quizzes/domain/progress";
import type { QuizDefaults } from "@/src/features/settings/domain/defaults";
import type { QuizSetSource } from "@/src/features/quizzes/domain/source";

type QuizSetupScreenProps = {
  quizSet: {
    id: string;
    title: string;
    provider: string | null;
    degradedGrounding: boolean;
    questions: Array<{ editedAt: Date | string | null }>;
    attempts: Array<{
      correctAnswers: number;
      totalQuestions: number;
      createdAt: Date | string;
    }>;
  };
  source: QuizSetSource | null;
  quizDefaults: QuizDefaults;
  resumable: SavedQuizProgress | null;
  onStart: (
    mode: QuizMode,
    showCorrectAnswer: boolean,
    shuffle: boolean,
    questionCount: number,
  ) => void;
  onResume: (progress: SavedQuizProgress) => void;
  onOpenHistory: () => void;
};

/** The panel a half-finished run leaves behind. */
function ResumePanel({
  quizSetId,
  resumable,
  onResume,
}: {
  quizSetId: string;
  resumable: SavedQuizProgress;
  onResume: (progress: SavedQuizProgress) => void;
}) {
  return (
    <div className="rounded-[28px] border border-primary/25 bg-primary/10 p-6">
      <p className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-primary">
        <ClockIcon className="size-4" />
        Unfinished attempt
      </p>
      <p className="mt-3 text-sm leading-7 text-foreground">
        You were on question {resumable.currentIndex + 1} of{" "}
        {resumable.deck.length}, with {Object.keys(resumable.answers).length}{" "}
        answered. Picking up keeps the order you already had.
      </p>
      <div className="mt-5 flex flex-wrap gap-3">
        <Button type="button" onClick={() => onResume(resumable)}>
          Resume quiz
        </Button>
        <Button
          type="button"
          variant="secondary"
          onClick={() => clearQuizProgress(quizSetId)}
        >
          Discard and start over
        </Button>
      </div>
    </div>
  );
}

export function QuizSetupScreen({
  quizSet,
  source,
  quizDefaults,
  resumable,
  onStart,
  onResume,
  onOpenHistory,
}: QuizSetupScreenProps) {
  const scores = summarizeAttemptScores(quizSet.attempts);
  // Retires the unverified-answer-key warning. Empty sets do not count as
  // checked — there would be nothing to have checked.
  const everyQuestionChecked =
    quizSet.questions.length > 0 &&
    quizSet.questions.every((question) => question.editedAt);

  return (
    <div className="grid gap-6 xl:grid-cols-[1.35fr_1fr] xl:items-start">
      <div className="grid gap-5">
        <div className="space-y-3">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
            {source?.kind === "collection" ? "Collection quiz" : "Document quiz"}
          </p>
          <h1 className="text-wrap-balance text-3xl leading-tight">
            {quizSet.title}
          </h1>
          <p className="text-base leading-8 text-muted">
            Set up this attempt, then answer at your own pace.
          </p>
        </div>

        {resumable ? (
          <ResumePanel
            quizSetId={quizSet.id}
            resumable={resumable}
            onResume={onResume}
          />
        ) : null}

        <QuizModeChooser
          totalQuestions={quizSet.questions.length}
          defaults={quizDefaults}
          onStart={onStart}
        />
      </div>

      <div className="grid gap-5">
        {/*
          The document page shows this under its own quiz panel, but a
          collection quiz only ever appears here — and it is degraded by
          construction whenever any source is a PDF, since the model reads
          extracted text rather than the files.
        */}
        <GenerationProvenance
          provider={quizSet.provider}
          degradedGrounding={quizSet.degradedGrounding}
          kind="quiz"
          checkedByUser={everyQuestionChecked}
        />

        {scores ? (
          <div className="overflow-hidden rounded-[28px] border border-border bg-surface shadow-[var(--shadow-soft)]">
            <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
                Your history
              </p>
              <button
                type="button"
                onClick={onOpenHistory}
                className="text-sm font-semibold text-primary hover:underline"
              >
                See all {scores.attemptCount}
              </button>
            </div>
            <StatStrip
              className="rounded-none border-0"
              stats={[
                { label: "Best", value: `${scores.best}%` },
                { label: "Average", value: `${scores.average}%` },
                {
                  label: "Latest",
                  value: `${scores.latest}%`,
                  valueTone: displayTone(getScoreTone(scores.latest)),
                },
              ]}
            />
            <div className="px-5 pb-5 pt-2">
              <QuizScoreChart attempts={quizSet.attempts} />
              {scores.delta !== null ? (
                <p
                  className={[
                    "mt-1 text-xs font-semibold",
                    getDeltaToneClassName(scores.delta),
                  ].join(" ")}
                >
                  {getDeltaLabel(scores.delta)}
                </p>
              ) : null}
            </div>
          </div>
        ) : null}

        <div className="rounded-[28px] border border-border bg-surface/70 px-5 py-5">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
            Keyboard
          </p>
          <dl className="mt-4 grid gap-2.5 text-sm text-muted">
            <div className="flex items-center gap-2.5">
              <dt>
                <Kbd>1–4</Kbd>
              </dt>
              <dd>choose an answer</dd>
            </div>
            <div className="flex items-center gap-2.5">
              <dt>
                <Kbd>Enter</Kbd>
              </dt>
              <dd>check, then advance</dd>
            </div>
            <div className="flex items-center gap-2.5">
              <dt>
                <Kbd>↑ ↓</Kbd>
              </dt>
              <dd>move between choices</dd>
            </div>
          </dl>
          <p className="mt-3 text-xs leading-5 text-muted">
            Shortcuts apply to a flashcard quiz, where one question is on screen
            at a time.
          </p>
        </div>
      </div>
    </div>
  );
}

/** The middle score band has no colour of its own; it reads as plain text. */
function displayTone(tone: ScoreTone) {
  return tone === "neutral" ? "foreground" : tone;
}
