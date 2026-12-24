"use client";

import { useActionState, useMemo, useState, useSyncExternalStore } from "react";
import {
  submitQuizAttemptAction,
  type QuizAttemptFormState,
} from "@/src/features/quizzes/actions/attempts";
import { Button } from "@/src/ui/button";
import { SubpageHeader } from "@/src/ui/app/subpage-header";
import { QuizAttemptHistory } from "@/src/features/quizzes/ui/quiz-attempt-history";
import { QuizQuestionsEditor } from "@/src/features/quizzes/ui/quiz-questions-editor";
import { QuizResultsScreen } from "@/src/features/quizzes/ui/quiz-results-screen";
import { QuizSetupScreen } from "@/src/features/quizzes/ui/quiz-setup-screen";
import { QuizSession, type QuizSessionOptions } from "@/src/features/quizzes/ui/quiz-session";
import { QuizFocusShell } from "@/src/features/quizzes/ui/quiz-focus-shell";
import { optionsFromDefaults } from "@/src/features/quizzes/ui/quiz-mode-chooser";
import { GenerationProvenance } from "@/src/features/documents/ui/generation-provenance";
import { scoreChange } from "@/src/features/quizzes/domain/session";
import { normalizeStoredAnswers } from "@/src/features/quizzes/domain/answers";
import {
  clearQuizProgress,
  parseQuizProgress,
  readRawQuizProgress,
  subscribeToQuizProgress,
  type SavedQuizProgress,
} from "@/src/features/quizzes/domain/progress";
import type { MissedCardsOffer } from "@/src/features/flashcards/domain/missed-cards";
import type { QuizDefaults } from "@/src/features/settings/domain/defaults";
import type { QuizSetSource } from "@/src/features/quizzes/domain/source";
import type { QuizSetSnapshot } from "@/src/features/quizzes/domain/types";

export type QuizSetView = "setup" | "history" | "edit";

type QuizSetScreensProps = {
  quizSet: QuizSetSnapshot;
  /** What each attempt can make flashcards from, by attempt id. */
  missedCards: Record<string, MissedCardsOffer>;
  source: QuizSetSource | null;
  quizDefaults: QuizDefaults;
  view: QuizSetView;
  /** Skip setup and start a run on the saved defaults (`?start=1`). */
  autoStart?: boolean;
  activeAttemptId?: string | undefined;
  /** Navigate within this set — `undefined` attempt means "the setup screen". */
  onOpenAttempt: (attemptId?: string) => void;
  /** A fresh run on the saved defaults, without setup. */
  onRetake: () => void;
  onOpenView: (view: QuizSetView) => void;
};

const subscribeToNothing = () => () => {};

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
  missedCards,
  source,
  quizDefaults,
  view,
  autoStart = false,
  activeAttemptId,
  onOpenAttempt,
  onRetake,
  onOpenView,
}: QuizSetScreensProps) {
  const [state, formAction, pending] = useActionState<
    QuizAttemptFormState,
    FormData
  >(submitQuizAttemptAction, {});

  // Ephemeral, per-attempt UI choice — not persisted.
  const [chosen, setChosen] = useState<QuizSessionOptions | null>(null);
  // A direct start waits for the browser: the run shuffles its questions when
  // it mounts, and that order must never be part of a server render.
  const hydrated = useSyncExternalStore(subscribeToNothing, () => true, () => false);
  const [autoOptions] = useState(() =>
    autoStart ? optionsFromDefaults(quizDefaults, quizSet.questions.length) : null,
  );
  // A retake must not silently overwrite a half-finished run: a fresh run
  // saves its own progress under the same key. Read once, when the direct
  // start mounts, and kept — the new run's own saves must not bring the
  // question back mid-quiz. On the server this is null, and nothing renders
  // from it until the browser has hydrated.
  const [unfinishedAtStart] = useState(() =>
    autoStart
      ? parseQuizProgress(
          readRawQuizProgress(quizSet.id),
          quizSet.id,
          quizSet.questions.map((question) => question.id),
        )
      : null,
  );
  const started = chosen ?? (hydrated && !unfinishedAtStart ? autoOptions : null);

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

  function resumeRun(progress: SavedQuizProgress) {
    setResumed(progress);
    setChosen({
      layout: "one",
      showCorrectAnswer: progress.showCorrectAnswer,
      shuffle: progress.shuffle,
      // Only full runs are ever saved, so a resume is always one.
      questionCount: quizSet.questions.length,
    });
  }

  const activeAttempt =
    quizSet.attempts.find((attempt) => attempt.id === activeAttemptId) ?? null;

  const sessionTitle = source?.label ?? quizSet.title;
  const sessionSubtitle =
    source?.kind === "collection" ? "Collection quiz" : source ? "Document quiz" : "Quiz";
  const questionCount = `${quizSet.questions.length} ${quizSet.questions.length === 1 ? "question" : "questions"}`;

  // --- Editing -------------------------------------------------------------
  // A separate screen, not controls hung off the question cards: the answer
  // key is visible in here, so it must not be reachable from a run in
  // progress. Reaching it needs a URL change, and a run is not one.
  if (view === "edit") {
    return (
      <div className="mx-auto flex w-full max-w-[880px] flex-col gap-5">
        <SubpageHeader
          backLabel={sessionTitle}
          onBack={() => onOpenView("setup")}
          title="Edit questions"
          description={`${sessionTitle} · ${questionCount}`}
          actions={
            <Button size="sm" onClick={() => onOpenView("setup")}>
              Done editing
            </Button>
          }
        />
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
      <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-5">
        <SubpageHeader
          backLabel={sessionTitle}
          onBack={() => onOpenView("setup")}
          title="Attempt history"
          description={`${sessionTitle} · ${sessionSubtitle} · ${questionCount}`}
          actions={
            quizSet.attempts.length > 0 ? (
              <Button size="sm" onClick={onRetake}>
                Start a fresh attempt
              </Button>
            ) : null
          }
        />
        <QuizAttemptHistory
          quizSet={quizSet}
          onOpenAttempt={(attemptId) => onOpenAttempt(attemptId)}
          onStartFresh={onRetake}
        />
      </div>
    );
  }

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
        subtitle={`${sessionSubtitle} · what you missed`}
        sourceLabel={source?.label}
        questions={weakQuestions}
        // A drill exists to teach the answers that were missed, so the key
        // and explanation are always shown, and it is never scored.
        options={{ layout: "one", showCorrectAnswer: true, shuffle: true, questionCount: weakQuestions.length }}
        practiceOnly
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
          missedCards={missedCards[activeAttempt.id] ?? null}
          provenance={provenance}
          onRetake={onRetake}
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

  // --- A direct start over an unfinished run: ask first --------------------
  if (autoOptions && hydrated && unfinishedAtStart) {
    // The live copy if there is one: another tab may have moved it on.
    const unfinished = resumable ?? unfinishedAtStart;

    return (
      <QuizFocusShell title={sessionTitle} subtitle={sessionSubtitle}>
        <section
          aria-labelledby="quiz-retake-choice"
          className="mx-auto mt-10 flex w-full max-w-[520px] flex-col gap-4 rounded-panel border border-border-stronger p-5"
        >
          <div className="flex flex-col gap-1">
            <h2 id="quiz-retake-choice" className="text-title font-semibold text-foreground">
              You have an unfinished attempt
            </h2>
            <p className="text-body">
              You were on question {unfinished.currentIndex + 1} of {unfinished.deck.length}, with{" "}
              {Object.keys(unfinished.answers).length} answered. Starting over clears those answers.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => resumeRun(unfinished)}>
              Resume quiz
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                clearQuizProgress(quizSet.id);
                setChosen(autoOptions);
              }}
            >
              Start over
            </Button>
          </div>
        </section>
      </QuizFocusShell>
    );
  }

  // --- A direct start, before the browser has taken over ------------------
  if (autoOptions) {
    return <QuizFocusShell title={sessionTitle} subtitle={sessionSubtitle}>{null}</QuizFocusShell>;
  }

  // --- Setup ---------------------------------------------------------------
  return (
    <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-5">
      <SubpageHeader
        backLabel="Study"
        backHref="/study"
        title={sessionTitle}
        description={`${sessionSubtitle} · ${questionCount}${quizSet.model ? ` · ${quizSet.model}` : ""}`}
        actions={
          <Button size="sm" variant="secondary" onClick={() => onOpenView("edit")}>
            Edit questions
          </Button>
        }
      />
      <QuizSetupScreen
        quizSet={quizSet}
        quizDefaults={quizDefaults}
        resumable={resumable}
        onStart={(options) => setChosen(options)}
        onResume={resumeRun}
        onOpenHistory={() => onOpenView("history")}
      />
    </div>
  );
}
