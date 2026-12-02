"use client";

import { useActionState, useMemo, useState, useSyncExternalStore } from "react";
import {
  submitQuizAttemptAction,
  type QuizAttemptFormState,
} from "@/src/features/quizzes/actions/attempts";
import { Button } from "@/src/ui/button";
import { ScreenHeader } from "@/src/ui/app/screen-header";
import { QuizAttemptHistory } from "@/src/features/quizzes/ui/quiz-attempt-history";
import { QuizQuestionsEditor } from "@/src/features/quizzes/ui/quiz-questions-editor";
import { QuizResultsScreen } from "@/src/features/quizzes/ui/quiz-results-screen";
import { QuizSetupScreen } from "@/src/features/quizzes/ui/quiz-setup-screen";
import { QuizSession, type QuizSessionOptions } from "@/src/features/quizzes/ui/quiz-session";
import { QuizFocusShell } from "@/src/features/quizzes/ui/quiz-focus-shell";
import { GenerationProvenance } from "@/src/features/documents/ui/generation-provenance";
import { scoreChange } from "@/src/features/quizzes/domain/session";
import { normalizeStoredAnswers } from "@/src/features/quizzes/domain/answers";
import {
  parseQuizProgress,
  readRawQuizProgress,
  subscribeToQuizProgress,
  type SavedQuizProgress,
} from "@/src/features/quizzes/domain/progress";
import type { QuizDefaults } from "@/src/features/settings/domain/defaults";
import type { QuizSetSource } from "@/src/features/quizzes/domain/source";
import type { QuizSetSnapshot } from "@/src/features/quizzes/domain/types";

export type QuizSetView = "setup" | "history" | "edit";

type QuizSetScreensProps = {
  quizSet: QuizSetSnapshot;
  source: QuizSetSource | null;
  quizDefaults: QuizDefaults;
  view: QuizSetView;
  activeAttemptId?: string | undefined;
  onBackToLibrary: () => void;
  /** Navigate within this set — `undefined` attempt means "a fresh run". */
  onOpenAttempt: (attemptId?: string) => void;
  onOpenView: (view: QuizSetView) => void;
};

/**
 * One saved quiz, and the screens it opens into: set up, sit, score, look
 * back, fix. Which one shows is part URL (`?attempt=`, `?view=`) and part
 * ephemeral run state.
 *
 * Mounted with a key of set + attempt by the workspace, so every one of these
 * `useState`s resets on a retake without any manual teardown.
 */
export function QuizSetScreens({
  quizSet,
  source,
  quizDefaults,
  view,
  activeAttemptId,
  onBackToLibrary,
  onOpenAttempt,
  onOpenView,
}: QuizSetScreensProps) {
  const [state, formAction, pending] = useActionState<
    QuizAttemptFormState,
    FormData
  >(submitQuizAttemptAction, {});

  // Ephemeral, per-attempt UI choice — not persisted.
  const [started, setStarted] = useState<QuizSessionOptions | null>(null);

  // Unscored re-run over just the questions missed on the active attempt.
  const [drilling, setDrilling] = useState(false);
  const [resumed, setResumed] = useState<SavedQuizProgress | null>(null);

  // localStorage is an external store, and the server has none — so it is read
  // through useSyncExternalStore with a null server snapshot. The snapshot is
  // the raw string, which stays referentially stable across reads; parsing
  // happens in a memo, since a fresh object per read would loop forever.
  const rawProgress = useSyncExternalStore(
    subscribeToQuizProgress,
    () => readRawQuizProgress(quizSet.id),
    () => null,
  );

  const questionIds = useMemo(
    () => quizSet.questions.map((question) => question.id),
    [quizSet.questions],
  );

  const resumable = useMemo(
    () => parseQuizProgress(rawProgress, quizSet.id, questionIds),
    [rawProgress, quizSet.id, questionIds],
  );

  const activeAttempt =
    quizSet.attempts.find((attempt) => attempt.id === activeAttemptId) ?? null;

  const meta = [
    `${quizSet.questions.length} questions`,
    `Runs ${quizSet.generationCount}`,
    `Model ${quizSet.model}`,
  ];

  // --- Editing -------------------------------------------------------------
  // A separate screen, not controls hung off the question cards: the answer
  // key is visible in here, so it must not be reachable from a run in
  // progress. Reaching it needs a URL change, and a run is not one.
  if (view === "edit") {
    return (
      <div className="grid gap-6">
        <ScreenHeader
          backLabel="All quizzes"
          onBack={onBackToLibrary}
          meta={meta}
        >
          <Button size="sm" variant="secondary" onClick={() => onOpenView("setup")}>
            Done editing
          </Button>
        </ScreenHeader>
        <div className="space-y-3">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
            Edit questions
          </p>
          <h1 className="text-wrap-balance text-3xl leading-tight">
            {quizSet.title}
          </h1>
        </div>
        <QuizQuestionsEditor
          quizSetId={quizSet.id}
          questions={quizSet.questions}
          unverified={quizSet.provider !== null && quizSet.provider !== "GEMINI"}
        />
      </div>
    );
  }

  // --- Attempt history -----------------------------------------------------
  if (view === "history") {
    return (
      <div className="grid gap-6">
        <ScreenHeader
          backLabel="All quizzes"
          onBack={onBackToLibrary}
          meta={meta}
        />
        <QuizAttemptHistory
          quizSet={quizSet}
          onOpenAttempt={(attemptId) => onOpenAttempt(attemptId)}
          onStartFresh={() => onOpenAttempt()}
        />
      </div>
    );
  }

  const sessionTitle = source?.label ?? quizSet.title;
  const sessionSubtitle =
    source?.kind === "collection" ? "Collection quiz" : source ? "Document quiz" : "Quiz";
  const provenance = (
    <div className="flex flex-col gap-2">
      <GenerationProvenance
        provider={quizSet.provider}
        degradedGrounding={quizSet.degradedGrounding}
        kind="quiz"
        checkedByUser={quizSet.questions.length > 0 && quizSet.questions.every((question) => question.editedAt)}
      />
      {quizSet.model ? (
        <span className="font-mono text-label text-faint">Questions and answer key by {quizSet.model}</span>
      ) : null}
    </div>
  );

  // --- Practising the questions worth another look --------------------------
  if (activeAttempt && drilling) {
    const answerMap = normalizeStoredAnswers(activeAttempt.answers);
    const weakQuestions = quizSet.questions.filter((question) => {
      const answer = answerMap[question.id];

      return answer?.choice !== question.correctChoice || answer?.confidence === "guessed";
    });

    return (
      <QuizSession
        quizSetId={quizSet.id}
        title={sessionTitle}
        subtitle={`${sessionSubtitle} · practising what you missed`}
        sourceLabel={source?.label}
        questions={weakQuestions}
        // A drill exists to teach the answers that were missed, so the key
        // and explanation are always shown, and it is never scored.
        options={{ layout: "one", showCorrectAnswer: true, shuffle: true, questionCount: weakQuestions.length }}
        formAction={formAction}
        pending={false}
        provenance={provenance}
      />
    );
  }

  // --- A scored attempt ----------------------------------------------------
  if (activeAttempt) {
    const change = scoreChange(quizSet.attempts, activeAttempt.id);

    return (
      <QuizFocusShell title={sessionTitle} subtitle={sessionSubtitle}>
        <QuizResultsScreen
          questions={quizSet.questions}
          answers={normalizeStoredAnswers(activeAttempt.answers)}
          sourceLabel={source?.label ?? null}
          previousScore={change?.previous ?? null}
          saved
          submittedAt={activeAttempt.createdAt}
          attemptId={activeAttempt.id}
          canMakeFlashcards={source?.kind === "document"}
          provenance={provenance}
          onRetake={() => onOpenAttempt()}
          onPractice={() => setDrilling(true)}
          onOpenHistory={() => onOpenView("history")}
        />
      </QuizFocusShell>
    );
  }

  // --- A run in progress ---------------------------------------------------
  if (started) {
    return (
      <QuizSession
        quizSetId={quizSet.id}
        title={sessionTitle}
        subtitle={sessionSubtitle}
        sourceLabel={source?.label}
        questions={quizSet.questions}
        options={started}
        resume={resumed}
        formAction={formAction}
        pending={pending}
        submitError={state.message}
        provenance={provenance}
      />
    );
  }

  // --- Setup ---------------------------------------------------------------
  return (
    <div className="grid gap-6">
      <ScreenHeader backLabel="All quizzes" onBack={onBackToLibrary} meta={meta}>
        <Button size="sm" variant="secondary" onClick={() => onOpenView("edit")}>
          Edit questions
        </Button>
      </ScreenHeader>
      <QuizSetupScreen
        quizSet={quizSet}
        source={source}
        quizDefaults={quizDefaults}
        resumable={resumable}
        onStart={(options) => setStarted(options)}
        onResume={(progress) => {
          setResumed(progress);
          setStarted({
            layout: "one",
            showCorrectAnswer: progress.showCorrectAnswer,
            shuffle: progress.shuffle,
            // Only full runs are ever saved, so a resume is always one.
            questionCount: quizSet.questions.length,
          });
        }}
        onOpenHistory={() => onOpenView("history")}
      />
    </div>
  );
}
