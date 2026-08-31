"use client";

import Link from "next/link";
import { useActionState, useMemo, useState, useSyncExternalStore } from "react";
import {
  submitQuizAttemptAction,
  type QuizAttemptFormState,
} from "@/src/features/quizzes/actions/attempts";
import {
  generateRemediationFlashcardsAction,
  type RemediationFlashcardsFormState,
} from "@/src/features/flashcards/actions/remediation";
import { GenerationProvenance } from "@/src/features/documents/ui/generation-provenance";
import { FlashcardQuizRunner } from "@/src/features/quizzes/ui/flashcard-quiz-runner";
import { QuizModeChooser, type QuizMode } from "@/src/features/quizzes/ui/quiz-mode-chooser";
import { QuizQuestionsEditor } from "@/src/features/quizzes/ui/quiz-questions-editor";
import { QuizScoreTrend } from "@/src/features/quizzes/ui/quiz-score-trend";
import { Button } from "@/src/ui/button";
import { normalizeStoredAnswers } from "@/src/features/quizzes/domain/answers";
import type { QuizDefaults } from "@/src/features/settings/domain/defaults";
import {
  clearQuizProgress,
  parseQuizProgress,
  readRawQuizProgress,
  subscribeToQuizProgress,
  type SavedQuizProgress,
} from "@/src/features/quizzes/domain/progress";

const dateFormatter = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
});

type QuizTakingSurfaceProps = {
  quizSet: {
    id: string;
    title: string;
    model: string;
    provider: string | null;
    degradedGrounding: boolean;
    generationCount: number;
    questions: Array<{
      id: string;
      prompt: string;
      choices: string[];
      correctChoice: number;
      explanation: string;
      position: number;
      editedAt: Date | string | null;
    }>;
    attempts: Array<{
      id: string;
      correctAnswers: number;
      totalQuestions: number;
      createdAt: Date | string;
      answers: unknown;
    }>;
  };
  /**
   * Where this quiz came from. Null-safe because a collection quiz has no
   * document to go back to — the "Back to document" links and the
   * make-flashcards-from-misses button only apply to document-backed quizzes.
   */
  source: {
    kind: "document" | "collection";
    label: string;
    href: string;
  } | null;
  /** What the chooser opens with. Read from settings on the quizzes page. */
  quizDefaults: QuizDefaults;
  activeAttemptId?: string;
};

function formatDuration(milliseconds: number) {
  const totalSeconds = Math.round(milliseconds / 1000);

  if (totalSeconds < 60) {
    return `${totalSeconds}s`;
  }

  return `${Math.floor(totalSeconds / 60)}m ${totalSeconds % 60}s`;
}

function getScorePercentage(correctAnswers: number, totalQuestions: number) {
  if (totalQuestions === 0) {
    return 0;
  }

  return Math.round((correctAnswers / totalQuestions) * 100);
}

function formatAttemptDate(value: Date | string) {
  return dateFormatter.format(typeof value === "string" ? new Date(value) : value);
}

export function QuizTakingSurface({
  quizSet,
  source,
  quizDefaults,
  activeAttemptId,
}: QuizTakingSurfaceProps) {
  const [state, formAction, pending] = useActionState<
    QuizAttemptFormState,
    FormData
  >(submitQuizAttemptAction, {});

  const [remediationState, remediationFormAction, remediationPending] = useActionState<
    RemediationFlashcardsFormState,
    FormData
  >(generateRemediationFlashcardsAction, {});

  // Ephemeral, per-attempt UI choice — not persisted. QuizTakingSurface is
  // remounted (via a key change in quizzes-workspace.tsx) whenever the
  // active attempt changes, so this naturally resets to the chooser on
  // every retake without any manual reset logic.
  const [started, setStarted] = useState<{
    mode: QuizMode;
    showCorrectAnswer: boolean;
    shuffle: boolean;
    questionCount: number;
  } | null>(null);

  // Unscored re-run over just the questions missed on the active attempt.
  const [drilling, setDrilling] = useState(false);

  // Fixing the quiz rather than sitting it. A separate view, not controls
  // hung off the question cards: the answer key is visible in here, so it
  // must not be reachable from a run in progress.
  const [editing, setEditing] = useState(false);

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

  // Retires the unverified-answer-key warning. Empty sets do not count as
  // checked — there would be nothing to have checked.
  const everyQuestionChecked =
    quizSet.questions.length > 0 &&
    quizSet.questions.every((question) => question.editedAt);

  const activeAttempt =
    quizSet.attempts.find((attempt) => attempt.id === activeAttemptId) ?? null;
  const activeAnswerMap = activeAttempt
    ? normalizeStoredAnswers(activeAttempt.answers)
    : {};
  const missedQuestions = activeAttempt
    ? quizSet.questions.filter(
        (question) => activeAnswerMap[question.id]?.choice !== question.correctChoice,
      )
    : [];
  // Right, but the student said they guessed — worth drilling even though the
  // score counted it.
  const guessedQuestions = activeAttempt
    ? quizSet.questions.filter(
        (question) =>
          activeAnswerMap[question.id]?.choice === question.correctChoice &&
          activeAnswerMap[question.id]?.confidence === "guessed",
      )
    : [];
  // Only present on attempts submitted since timing was recorded.
  const timedAnswers = Object.values(activeAnswerMap).filter(
    (answer) => answer.elapsedMs !== null,
  );
  const totalElapsedMs = timedAnswers.reduce(
    (sum, answer) => sum + (answer.elapsedMs ?? 0),
    0,
  );

  // Everything worth another look, kept in question order.
  const weakQuestions = activeAttempt
    ? quizSet.questions.filter(
        (question) =>
          missedQuestions.includes(question) || guessedQuestions.includes(question),
      )
    : [];

  function openQuizAttempt(attemptId?: string) {
    const params = new URLSearchParams();
    params.set("set", quizSet.id);

    if (attemptId) {
      params.set("attempt", attemptId);
    }

    window.history.pushState(null, "", `/quizzes?${params.toString()}`);
  }

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-3 text-xs uppercase tracking-[0.14em] text-muted">
          <span>{quizSet.questions.length} questions</span>
          <span>Runs {quizSet.generationCount}</span>
          <span>Model {quizSet.model}</span>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <span className="text-sm text-muted">
            {activeAttempt
              ? `Scored ${activeAttempt.correctAnswers}/${activeAttempt.totalQuestions}`
              : quizSet.attempts.length > 0
                ? `${quizSet.attempts.length} saved attempts`
                : "No attempts submitted yet"}
          </span>
          {/* Hidden mid-run: the editor shows the answer key. */}
          {!started && !drilling ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setEditing((value) => !value)}
            >
              {editing ? "Done editing" : "Edit questions"}
            </Button>
          ) : null}
        </div>
      </div>

      {/*
        The document page shows this under its own quiz panel, but a
        collection quiz only ever appears here — and it is degraded by
        construction whenever any source is a PDF, since the model reads
        extracted text rather than the files.

        Kept above every branch: the warning is most needed while the quiz is
        actually being answered, which is when a wrong key would be believed.
      */}
      <GenerationProvenance
        provider={quizSet.provider}
        degradedGrounding={quizSet.degradedGrounding}
        kind="quiz"
        checkedByUser={everyQuestionChecked}
      />

      {editing ? (
        <div className="grid gap-5">
          <QuizQuestionsEditor
            quizSetId={quizSet.id}
            questions={quizSet.questions}
            unverified={quizSet.provider !== null && quizSet.provider !== "GEMINI"}
          />
          <div>
            <Button variant="secondary" onClick={() => setEditing(false)}>
              Done editing
            </Button>
          </div>
        </div>
      ) : activeAttempt && drilling ? (
        <FlashcardQuizRunner
          quizSetId={quizSet.id}
          questions={weakQuestions}
          // A drill exists to teach the answers that were missed, so the key
          // and explanation are always shown.
          showCorrectAnswer
          shuffle
          practice
          practiceLabel="drill"
          exitLabel="Back to results"
          formAction={formAction}
          pending={false}
          onExit={() => setDrilling(false)}
        />
      ) : activeAttempt ? (
        <div className="grid gap-5">
          <div className="rounded-[28px] border border-primary/15 bg-primary/10 p-6">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary">
              Latest score
            </p>
            <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="font-serif text-5xl text-foreground">
                  {getScorePercentage(
                    activeAttempt.correctAnswers,
                    activeAttempt.totalQuestions,
                  )}
                  %
                </p>
                <p className="mt-2 text-sm leading-7 text-muted">
                  {activeAttempt.correctAnswers} correct out of{" "}
                  {activeAttempt.totalQuestions} questions.
                  {missedQuestions.length > 0
                    ? ` ${missedQuestions.length} to review.`
                    : ""}
                  {guessedQuestions.length > 0
                    ? ` ${guessedQuestions.length} you got right by guessing.`
                    : ""}
                </p>
              </div>
              <div className="text-sm leading-7 text-muted">
                Submitted {formatAttemptDate(activeAttempt.createdAt)}
                {timedAnswers.length > 0 ? (
                  <>
                    <br />
                    Took {formatDuration(totalElapsedMs)}, averaging{" "}
                    {formatDuration(totalElapsedMs / timedAnswers.length)} a
                    question
                  </>
                ) : null}
              </div>
            </div>

            {remediationState.message ? (
              <div className="mt-4 rounded-2xl border border-error/15 bg-error/10 px-4 py-3 text-sm text-error">
                {remediationState.message}
              </div>
            ) : null}

            <div className="mt-5 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => openQuizAttempt()}
                className="inline-flex h-11 items-center justify-center rounded-full border border-primary bg-primary px-5 text-sm font-semibold text-white hover:bg-primary-strong"
              >
                Retake quiz
              </button>
              {source ? (
                <Link
                  href={source.href}
                  className="inline-flex h-11 items-center justify-center rounded-full border border-border bg-surface px-5 text-sm font-semibold text-foreground hover:bg-surface-strong"
                >
                  {source.kind === "collection"
                    ? "Back to documents"
                    : "Back to document"}
                </Link>
              ) : null}
              {weakQuestions.length > 0 ? (
                <>
                  {/* The drill runs entirely client-side over questions already
                      loaded, so a collection quiz can use it too. */}
                  <button
                    type="button"
                    onClick={() => setDrilling(true)}
                    className="inline-flex h-11 items-center justify-center rounded-full border border-border bg-surface px-5 text-sm font-semibold text-foreground hover:bg-surface-strong"
                  >
                    Drill the {weakQuestions.length} worth another look
                  </button>
                  {/*
                    Remediation cards are appended to the source document's own
                    deck, and a deck is still strictly one-per-document — so a
                    collection quiz has nowhere to put them. The server action
                    enforces the same rule.
                  */}
                  {source?.kind === "document" ? (
                  <form action={remediationFormAction}>
                    <input type="hidden" name="attemptId" value={activeAttempt.id} />
                    <button
                      type="submit"
                      disabled={remediationPending}
                      className="inline-flex h-11 items-center justify-center rounded-full border border-border bg-surface px-5 text-sm font-semibold text-foreground hover:bg-surface-strong disabled:opacity-60"
                    >
                      {remediationPending
                        ? "Making flashcards..."
                        : `Make flashcards from ${weakQuestions.length} weak question${
                            weakQuestions.length === 1 ? "" : "s"
                          }`}
                    </button>
                  </form>
                  ) : null}
                </>
              ) : null}
            </div>
          </div>

          <div className="grid gap-4">
            {quizSet.questions.map((question) => {
              const answer = activeAnswerMap[question.id];
              const selectedChoice = answer?.choice;

              return (
                <div
                  key={question.id}
                  className="rounded-[28px] border border-border bg-background/70 p-6"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
                      Question {question.position + 1}
                      {answer?.elapsedMs != null
                        ? ` · ${formatDuration(answer.elapsedMs)}`
                        : ""}
                    </p>
                    <span
                      className={[
                        "rounded-full border px-3 py-1 text-xs font-semibold uppercase tracking-[0.16em]",
                        selectedChoice === question.correctChoice
                          ? "border-success/15 bg-success/10 text-success"
                          : "border-error/15 bg-error/10 text-error",
                      ].join(" ")}
                    >
                      {selectedChoice === question.correctChoice
                        ? "Correct"
                        : "Needs review"}
                    </span>
                  </div>
                  <p className="mt-4 text-xl leading-8 text-foreground">
                    {question.prompt}
                  </p>

                  <div className="mt-5 grid gap-3">
                    {question.choices.map((choice, index) => {
                      const isSelected = selectedChoice === index;
                      const isCorrect = question.correctChoice === index;

                      return (
                        <div
                          key={`${question.id}-${index}`}
                          className={[
                            "rounded-[22px] border px-4 py-4 text-sm leading-7",
                            isCorrect
                              ? "border-success/15 bg-success/10 text-foreground"
                              : isSelected
                                ? "border-error/15 bg-error/10 text-foreground"
                                : "border-border bg-surface text-muted",
                          ].join(" ")}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <span className="font-semibold text-foreground">
                              {choice}
                            </span>
                            {isCorrect ? (
                              <span className="text-xs font-semibold uppercase tracking-[0.16em] text-success">
                                Correct answer
                              </span>
                            ) : null}
                            {isSelected && !isCorrect ? (
                              <span className="text-xs font-semibold uppercase tracking-[0.16em] text-error">
                                Your answer
                              </span>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="mt-5 rounded-[22px] border border-border bg-surface px-4 py-4">
                    <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
                      Explanation
                    </p>
                    <p className="mt-3 text-sm leading-7 text-foreground">
                      {question.explanation}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : !started ? (
        <div className="grid gap-5">
          {resumable ? (
            <div className="rounded-[28px] border border-primary/15 bg-primary/10 p-6">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary">
                Unfinished attempt
              </p>
              <p className="mt-3 text-sm leading-7 text-foreground">
                You were on question {resumable.currentIndex + 1} of{" "}
                {resumable.deck.length}, with{" "}
                {Object.keys(resumable.answers).length} answered. Picking up
                keeps the order you already had.
              </p>
              <div className="mt-5 flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setResumed(resumable);
                    setStarted({
                      mode: "flashcard",
                      showCorrectAnswer: resumable.showCorrectAnswer,
                      shuffle: resumable.shuffle,
                      // Only full runs are ever saved, so a resume is always one.
                      questionCount: quizSet.questions.length,
                    });
                  }}
                  className="inline-flex h-11 items-center justify-center rounded-full border border-primary bg-primary px-5 text-sm font-semibold text-white hover:bg-primary-strong"
                >
                  Resume quiz
                </button>
                <button
                  type="button"
                  onClick={() => clearQuizProgress(quizSet.id)}
                  className="inline-flex h-11 items-center justify-center rounded-full border border-border bg-surface px-5 text-sm font-semibold text-foreground hover:bg-surface-strong"
                >
                  Discard and start over
                </button>
              </div>
            </div>
          ) : null}

          <QuizModeChooser
            totalQuestions={quizSet.questions.length}
            defaults={quizDefaults}
            onStart={(mode, showCorrectAnswer, shuffle, questionCount) =>
              setStarted({ mode, showCorrectAnswer, shuffle, questionCount })
            }
          />
        </div>
      ) : started.mode === "flashcard" ? (
        <FlashcardQuizRunner
          quizSetId={quizSet.id}
          questions={quizSet.questions}
          showCorrectAnswer={started.showCorrectAnswer}
          shuffle={started.shuffle}
          limit={started.questionCount}
          // A run over part of the set cannot be a scored attempt: the server
          // requires every question answered, and a short run in the history
          // would not be comparable to a full one.
          practice={started.questionCount < quizSet.questions.length}
          initialProgress={resumed}
          formAction={formAction}
          pending={pending}
          submitError={state.message}
          onExit={() => setStarted(null)}
        />
      ) : (
        <form action={formAction} className="grid gap-5">
          <input type="hidden" name="quizSetId" value={quizSet.id} />

          {state.message ? (
            <div className="rounded-2xl border border-error/15 bg-error/10 px-4 py-3 text-sm text-error">
              {state.message}
            </div>
          ) : null}

          {quizSet.questions.map((question) => (
            <fieldset
              key={question.id}
              className="rounded-[28px] border border-border bg-background/70 p-6"
            >
              <legend className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
                Question {question.position + 1}
              </legend>
              <p className="mt-4 text-xl leading-8 text-foreground">
                {question.prompt}
              </p>
              <div className="mt-5 grid gap-3">
                {question.choices.map((choice, index) => {
                  const inputId = `${question.id}-${index}`;

                  return (
                    <label
                      key={inputId}
                      htmlFor={inputId}
                      className="flex cursor-pointer items-start gap-3 rounded-[22px] border border-border bg-surface px-4 py-4 text-sm leading-7 text-foreground hover:border-primary/20 hover:bg-surface-strong/80"
                    >
                      <input
                        id={inputId}
                        type="radio"
                        name={`answer-${question.id}`}
                        value={index}
                        className="mt-1 h-4 w-4 border-border text-primary focus:ring-primary"
                      />
                      <span>{choice}</span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          ))}

          <div className="flex flex-wrap gap-3">
            <Button type="submit" size="lg" disabled={pending}>
              {pending ? "Submitting quiz..." : "Submit quiz"}
            </Button>
            {source ? (
              <Link
                href={source.href}
                className="inline-flex h-12 items-center justify-center rounded-full border border-border bg-surface px-6 text-sm font-semibold text-foreground hover:bg-surface-strong"
              >
                {source.kind === "collection"
                  ? "Back to documents"
                  : "Back to document"}
              </Link>
            ) : null}
          </div>
        </form>
      )}

      {quizSet.attempts.length > 0 ? (
          <div className="rounded-[28px] border border-border bg-background/70 p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
                  Recent attempts
              </p>
              <p className="mt-3 text-sm leading-7 text-muted">
                Saved results stay attached to this quiz set until the quiz is regenerated.
              </p>
            </div>
            <button
              type="button"
              onClick={() => openQuizAttempt()}
              className="text-sm font-semibold text-primary"
            >
              Start a fresh attempt
            </button>
          </div>

          <div className="mt-5">
            <QuizScoreTrend attempts={quizSet.attempts} />

            <div className="grid gap-3 sm:grid-cols-2">
              {quizSet.attempts.map((attempt) => {
              const percentage = getScorePercentage(
                attempt.correctAnswers,
                attempt.totalQuestions,
              );
              const active = activeAttempt?.id === attempt.id;

              return (
                <button
                  key={attempt.id}
                  type="button"
                  onClick={() => openQuizAttempt(attempt.id)}
                  className={[
                    "rounded-[22px] border px-4 py-4 text-left",
                    active
                      ? "border-primary/25 bg-primary/10"
                      : "border-border bg-surface hover:border-primary/20 hover:bg-surface-strong/80",
                  ].join(" ")}
                >
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-sm font-semibold text-foreground">
                      {percentage}% score
                    </p>
                    <span className="text-xs uppercase tracking-[0.16em] text-muted">
                      {attempt.correctAnswers}/{attempt.totalQuestions}
                    </span>
                  </div>
                  <p className="mt-2 text-sm leading-7 text-muted">
                    Submitted {formatAttemptDate(attempt.createdAt)}
                  </p>
                </button>
              );
              })}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
