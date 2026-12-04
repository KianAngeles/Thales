"use client";

import { Button } from "@/src/ui/button";
import { Kbd } from "@/src/ui/kbd";
import { StatStrip } from "@/src/ui/stat-strip";
import { GenerationProvenance } from "@/src/features/documents/ui/generation-provenance";
import { QuizModeChooser } from "@/src/features/quizzes/ui/quiz-mode-chooser";
import type { QuizSessionOptions } from "@/src/features/quizzes/ui/quiz-session";
import {
  QuizScoreChart,
  getDeltaLabel,
  summarizeAttemptScores,
} from "@/src/features/quizzes/ui/quiz-score-trend";
import { clearQuizProgress, type SavedQuizProgress } from "@/src/features/quizzes/domain/progress";
import type { QuizDefaults } from "@/src/features/settings/domain/defaults";

type QuizSetupScreenProps = {
  quizSet: {
    id: string;
    provider: string | null;
    degradedGrounding: boolean;
    questions: Array<{ editedAt: Date | string | null }>;
    attempts: Array<{
      correctAnswers: number;
      totalQuestions: number;
      createdAt: Date | string;
    }>;
  };
  quizDefaults: QuizDefaults;
  resumable: SavedQuizProgress | null;
  onStart: (options: QuizSessionOptions) => void;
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
    <section
      aria-labelledby="quiz-resume"
      className="flex flex-col gap-4 rounded-panel border border-border-stronger p-[18px] sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex min-w-0 flex-col gap-0.5">
        <h2 id="quiz-resume" className="text-meta font-medium text-faint">
          Unfinished attempt
        </h2>
        <p className="text-foreground">
          You were on question {resumable.currentIndex + 1} of {resumable.deck.length}, with{" "}
          {Object.keys(resumable.answers).length} answered. Picking up keeps the order you had.
        </p>
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        <Button type="button" onClick={() => onResume(resumable)}>
          Resume quiz
        </Button>
        <Button type="button" variant="secondary" onClick={() => clearQuizProgress(quizSetId)}>
          Discard
        </Button>
      </div>
    </section>
  );
}

const SHORTCUTS = [
  { keys: "1–4", label: "choose an answer" },
  { keys: "Enter", label: "check, then go on" },
  { keys: "↑ ↓", label: "move between choices" },
];

/**
 * Before a run: an unfinished attempt to pick up, how this run will go, and
 * on the side how earlier attempts went. The title and the way back are the
 * page header's.
 */
export function QuizSetupScreen({
  quizSet,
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
    quizSet.questions.length > 0 && quizSet.questions.every((question) => question.editedAt);

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] lg:items-start">
      <div className="flex min-w-0 flex-col gap-4">
        {resumable ? <ResumePanel quizSetId={quizSet.id} resumable={resumable} onResume={onResume} /> : null}

        <QuizModeChooser totalQuestions={quizSet.questions.length} defaults={quizDefaults} onStart={onStart} />

        {/* A collection quiz only ever appears here, and it is degraded by
            construction whenever a source is a PDF, since the model reads
            extracted text rather than the files. */}
        <GenerationProvenance
          provider={quizSet.provider}
          degradedGrounding={quizSet.degradedGrounding}
          kind="quiz"
          checkedByUser={everyQuestionChecked}
        />
      </div>

      <div className="flex min-w-0 flex-col gap-4">
        {scores ? (
          <section aria-labelledby="quiz-history" className="overflow-hidden rounded-panel border border-border">
            <div className="flex items-baseline justify-between gap-3 bg-surface px-4 py-3">
              <h2 id="quiz-history" className="text-meta font-medium text-faint">
                Your attempts
              </h2>
              <button
                type="button"
                onClick={onOpenHistory}
                className="rounded-row text-meta font-medium text-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                See all {scores.attemptCount}
              </button>
            </div>
            <StatStrip
              className="rounded-none border-x-0 border-b-0"
              stats={[
                { label: "Best", value: `${scores.best}%` },
                { label: "Average", value: `${scores.average}%` },
                { label: "Latest", value: `${scores.latest}%` },
              ]}
            />
            {scores.attemptCount > 1 ? (
              <div className="border-t border-border px-4 pt-3 pb-3.5">
                <QuizScoreChart attempts={quizSet.attempts} />
                {scores.delta !== null ? (
                  <p className="mt-1 font-mono text-meta text-muted">{getDeltaLabel(scores.delta)}</p>
                ) : null}
              </div>
            ) : null}
          </section>
        ) : null}

        <section aria-labelledby="quiz-keys" className="flex flex-col gap-3 rounded-panel border border-border p-4">
          <h2 id="quiz-keys" className="text-meta font-medium text-faint">
            Keyboard, one at a time
          </h2>
          <dl className="flex flex-col gap-2 text-muted">
            {SHORTCUTS.map((shortcut) => (
              <div key={shortcut.keys} className="flex items-center gap-2.5">
                <dt>
                  <Kbd>{shortcut.keys}</Kbd>
                </dt>
                <dd>{shortcut.label}</dd>
              </div>
            ))}
          </dl>
        </section>
      </div>
    </div>
  );
}
