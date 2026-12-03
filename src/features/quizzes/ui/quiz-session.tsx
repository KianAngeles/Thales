"use client";

import { startTransition, useCallback, useState, type ReactNode } from "react";
import {
  buildDeck,
  FlashcardQuizRunner,
  type DeckEntry,
  type RunProgress,
} from "@/src/features/quizzes/ui/flashcard-quiz-runner";
import { QuizAllQuestions } from "@/src/features/quizzes/ui/quiz-all-questions";
import { QuizFocusShell, QuizSegments } from "@/src/features/quizzes/ui/quiz-focus-shell";
import { QuizResultsScreen } from "@/src/features/quizzes/ui/quiz-results-screen";
import { countAnswered, QUIZ_LAYOUT_LABELS, type QuizLayout } from "@/src/features/quizzes/domain/session";
import type { SavedQuizProgress } from "@/src/features/quizzes/domain/progress";

type Question = {
  id: string;
  prompt: string;
  choices: string[];
  correctChoice: number;
  explanation: string;
  position: number;
};

export type QuizSessionOptions = {
  layout: QuizLayout;
  showCorrectAnswer: boolean;
  shuffle: boolean;
  questionCount: number;
};

/**
 * A quiz being taken, in focus mode, in either layout.
 *
 * The deck (order, shuffled choices, a short run's sample) and the answers
 * live here rather than in either layout, so switching between One at a time
 * and All questions mid-quiz keeps both. A run shorter than the quiz is
 * practice: graded on this screen and never saved, as before.
 */
export function QuizSession({
  quizSetId,
  title,
  subtitle,
  sourceLabel,
  questions,
  options,
  resume,
  formAction,
  pending,
  submitError,
  provenance,
  practiceOnly = false,
}: {
  quizSetId: string;
  title: string;
  subtitle: string;
  sourceLabel?: string;
  questions: Question[];
  options: QuizSessionOptions;
  resume?: SavedQuizProgress | null;
  formAction: (payload: FormData) => void;
  pending: boolean;
  submitError?: string;
  provenance?: ReactNode;
  /**
   * Never scored, whatever its length: a run over part of a quiz (the
   * questions missed last time) would fail the server's every-question rule
   * and, if it passed, post a score that is not comparable to the others.
   */
  practiceOnly?: boolean;
}) {
  const practice = practiceOnly || options.questionCount < questions.length;
  const [run, setRun] = useState(0);
  const [layout, setLayout] = useState<QuizLayout>(resume ? "one" : options.layout);
  // Built once per run, after the student pressed start, so the random order
  // is never part of a server render.
  const [deck, setDeck] = useState<DeckEntry[]>(() =>
    buildDeck(questions, options.shuffle).slice(0, options.questionCount),
  );
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [progress, setProgress] = useState<RunProgress | null>(null);
  const [practiceResult, setPracticeResult] = useState<Record<string, number> | null>(null);

  const onProgress = useCallback((next: RunProgress) => {
    setProgress(next);
    setDeck(next.deck);
    setAnswers(next.answers);
  }, []);

  function switchLayout(next: QuizLayout) {
    if (next === layout) {
      return;
    }

    setProgress(null);
    setLayout(next);
  }

  // A useActionState action called from an event handler has to run inside a
  // transition, or its pending flag never turns on while the attempt saves.
  function submitForm(formData: FormData) {
    startTransition(() => formAction(formData));
  }

  function restart() {
    setDeck(buildDeck(questions, options.shuffle).slice(0, options.questionCount));
    setAnswers({});
    setProgress(null);
    setPracticeResult(null);
    setRun((value) => value + 1);
  }

  function submitAll() {
    if (practice) {
      setPracticeResult(answers);
      return;
    }

    const formData = new FormData();
    formData.set("quizSetId", quizSetId);

    for (const entry of deck) {
      const choice = answers[entry.question.id];

      if (choice !== undefined) {
        formData.set(`answer-${entry.question.id}`, String(choice));
      }
    }

    submitForm(formData);
  }

  const ids = deck.map((entry) => entry.question.id);
  const answeredCount = countAnswered(ids, answers);

  if (practiceResult) {
    const asked = deck.map((entry) => entry.question);

    return (
      <QuizFocusShell title={title} subtitle={subtitle}>
        <QuizResultsScreen
          questions={asked}
          answers={Object.fromEntries(
            asked.map((question) => [
              question.id,
              practiceResult[question.id] === undefined
                ? undefined
                : { choice: practiceResult[question.id], confidence: null, elapsedMs: null },
            ]),
          )}
          sourceLabel={sourceLabel ?? null}
          previousScore={null}
          saved={false}
          canMakeFlashcards={false}
          provenance={provenance}
          onRetake={restart}
        />
      </QuizFocusShell>
    );
  }

  const segments =
    layout === "one"
      ? deck.map((entry, index) => {
          const answer = answers[entry.question.id];

          if (answer !== undefined) {
            return answer === entry.question.correctChoice ? ("right" as const) : ("wrong" as const);
          }

          return index === (progress?.currentIndex ?? 0) ? ("current" as const) : ("todo" as const);
        })
      : deck.map((entry) => (answers[entry.question.id] !== undefined ? ("answered" as const) : ("todo" as const)));

  const firstOpen = Math.max(0, deck.findIndex((entry) => answers[entry.question.id] === undefined));

  return (
    <QuizFocusShell
      title={title}
      subtitle={practice ? `${subtitle} · practice, not saved` : subtitle}
      progress={
        <QuizSegments
          states={segments}
          label="Quiz progress"
          valueNow={answeredCount}
          text={
            layout === "one"
              ? `${Math.min((progress?.currentIndex ?? 0) + 1, deck.length)} / ${deck.length}`
              : `${answeredCount} / ${deck.length} answered`
          }
        />
      }
      actions={
        <div role="group" aria-label="Quiz layout" className="flex rounded-control border border-border-strong p-0.5">
          {(["one", "all"] as const).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={layout === option}
              onClick={() => switchLayout(option)}
              className={[
                "h-[26px] rounded-row px-2.5 text-meta font-medium whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                layout === option ? "bg-active text-foreground" : "text-faint hover:text-foreground",
              ].join(" ")}
            >
              {QUIZ_LAYOUT_LABELS[option]}
            </button>
          ))}
        </div>
      }
    >
      <div className="flex flex-1 flex-col justify-center">
        {layout === "one" ? (
          <FlashcardQuizRunner
            key={`one-${run}`}
            quizSetId={quizSetId}
            questions={questions}
            showCorrectAnswer={options.showCorrectAnswer}
            shuffle={options.shuffle}
            limit={options.questionCount}
            practice={practice}
            sourceLabel={sourceLabel}
            initialProgress={
              resume && run === 0 && progress === null && answeredCount === 0
                ? resume
                : {
                    deck: deck.map((entry) => ({ questionId: entry.question.id, choiceOrder: entry.choiceOrder })),
                    currentIndex: firstOpen,
                    answers,
                    skippedIds: [],
                  }
            }
            onProgress={onProgress}
            onPracticeDone={(finalAnswers) => setPracticeResult(finalAnswers)}
            formAction={submitForm}
            pending={pending}
            submitError={submitError}
            onExit={() => setPracticeResult(answers)}
          />
        ) : (
          <QuizAllQuestions
            key={`all-${run}`}
            deck={deck}
            answers={answers}
            onAnswer={(questionId, choice) => setAnswers((current) => ({ ...current, [questionId]: choice }))}
            sourceLabel={sourceLabel}
            pending={pending}
            submitError={submitError}
            practice={practice}
            onSubmit={submitAll}
          />
        )}
      </div>
    </QuizFocusShell>
  );
}
