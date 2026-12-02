"use client";

import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { QuizQuestionCard } from "@/src/features/quizzes/ui/quiz-question-card";
import { Button } from "@/src/ui/button";
import { ChatIcon } from "@/src/ui/icons";
import { useAskWidget } from "@/src/features/study-partner/ui/widget/ask-widget-context";
import type { AnswerConfidence } from "@/src/features/quizzes/domain/answers";
import {
  clearQuizProgress,
  saveQuizProgress,
  type SavedQuizProgress,
} from "@/src/features/quizzes/domain/progress";

type FlashcardQuestion = {
  id: string;
  prompt: string;
  choices: string[];
  correctChoice: number;
  explanation: string;
  position: number;
};

// A question paired with the order its choices are shown in. `choiceOrder`
// maps display position -> stored choice index, so the answer key stays in
// stored-index space: `selectedChoice`, `answers`, and the submitted FormData
// all hold stored indices, which is what the server scores against.
export type DeckEntry = {
  question: FlashcardQuestion;
  choiceOrder: number[];
};

/** Where a run stands, for the session header and the layout switch. */
export type RunProgress = {
  deck: DeckEntry[];
  currentIndex: number;
  answers: Record<string, number>;
  skippedIds: string[];
  checked: boolean;
};

function shuffleArray<T>(items: T[]) {
  const result = [...items];

  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [result[index], result[swapIndex]] = [result[swapIndex], result[index]];
  }

  return result;
}

// Rebuilds the exact deck a saved attempt was using, so resuming keeps the
// shuffled order it had rather than reshuffling under the user.
function restoreDeck(
  questions: FlashcardQuestion[],
  progress: Pick<SavedQuizProgress, "deck">,
  limit?: number,
): DeckEntry[] | null {
  const byId = new Map(questions.map((question) => [question.id, question]));
  const deck: DeckEntry[] = [];

  for (const entry of progress.deck) {
    const question = byId.get(entry.questionId);

    // A choiceOrder that is not a permutation of this question's choices would
    // hide or duplicate an option, so fall back to a fresh deck instead.
    const isPermutation =
      question !== undefined &&
      entry.choiceOrder.length === question.choices.length &&
      new Set(entry.choiceOrder).size === question.choices.length &&
      entry.choiceOrder.every(
        (index) => index >= 0 && index < question.choices.length,
      );

    if (!question || !isPermutation) {
      return null;
    }

    deck.push({ question, choiceOrder: entry.choiceOrder });
  }

  // A short run carries a short deck; anything else would hide questions.
  return deck.length === Math.min(limit ?? questions.length, questions.length) ? deck : null;
}

export function buildDeck(questions: FlashcardQuestion[], shuffle: boolean): DeckEntry[] {
  const ordered = shuffle ? shuffleArray(questions) : questions;

  return ordered.map((question) => {
    const identityOrder = question.choices.map((_, index) => index);

    return {
      question,
      choiceOrder: shuffle ? shuffleArray(identityOrder) : identityOrder,
    };
  });
}

type FlashcardQuizRunnerProps = {
  quizSetId: string;
  questions: FlashcardQuestion[];
  showCorrectAnswer: boolean;
  shuffle: boolean;
  formAction: (payload: FormData) => void;
  pending: boolean;
  submitError?: string;
  onExit: () => void;
  // Practice runs drill a subset (the questions missed on an attempt) and are
  // deliberately not scored: the server requires a full set of answers, and a
  // perfect run over only the previously-missed questions would distort the
  // score trend. Finishing one just returns to the results.
  practice?: boolean;
  /** Unused since the session shell took over the header; kept for callers. */
  exitLabel?: string;
  /** What a practice run is called on its finish button. */
  practiceLabel?: string;
  /** Caps the deck, for a short practice run over part of the set. */
  limit?: number;
  initialProgress?: (Pick<SavedQuizProgress, "deck" | "currentIndex" | "answers"> & { skippedIds?: string[] }) | null;
  /** Kept for callers; the session shell shows the title now. */
  quizTitle?: string;
  /** "From API", beside the question number. */
  sourceLabel?: string;
  /** Called whenever the run moves, so the shell can draw its progress. */
  onProgress?: (progress: RunProgress) => void;
  /** A finished practice run, handed back to be shown as unsaved results. */
  onPracticeDone?: (answers: Record<string, number>) => void;
};

export function FlashcardQuizRunner({
  quizSetId,
  questions,
  showCorrectAnswer,
  shuffle,
  formAction,
  pending,
  submitError,
  onExit,
  practice = false,
  practiceLabel = "practice run",
  limit,
  initialProgress = null,
  sourceLabel,
  onProgress,
  onPracticeDone,
}: FlashcardQuizRunnerProps) {
  // Shuffled once when the runner mounts, which only happens after the user
  // starts the quiz — so the random order is never part of a server render
  // and cannot cause a hydration mismatch. A resumed attempt keeps the deck it
  // was already using.
  // Resolved together: a save that cannot rebuild its deck is discarded whole,
  // rather than resuming at an index and answer set the fresh deck never had.
  const [initialState] = useState(() => {
    const restoredDeck = initialProgress
      ? restoreDeck(questions, initialProgress, limit)
      : null;

    if (initialProgress && restoredDeck) {
      return {
        deck: restoredDeck,
        // Resuming re-presents the question the user was on rather than
        // trusting a half-finished check, so it starts unanswered; any stored
        // answer for it is overwritten when they check again.
        currentIndex: initialProgress.currentIndex,
        answers: initialProgress.answers,
        skippedIds: initialProgress.skippedIds ?? [],
      };
    }

    return {
      // Sliced after shuffling, so a short run is a random sample of the set
      // rather than always its opening questions.
      deck: buildDeck(questions, shuffle).slice(0, limit ?? questions.length),
      currentIndex: 0,
      answers: {} as Record<string, number>,
      skippedIds: [] as string[],
    };
  });

  // The deck order is state rather than a constant because skipping rotates a
  // question to the back of it.
  const [deck, setDeck] = useState(initialState.deck);
  const [currentIndex, setCurrentIndex] = useState(initialState.currentIndex);
  const [answers, setAnswers] = useState(initialState.answers);
  const [skippedIds, setSkippedIds] = useState<string[]>(
    initialState.skippedIds,
  );
  const [selectedChoice, setSelectedChoice] = useState<number | null>(null);
  const [checked, setChecked] = useState(false);
  // How sure the student was, per question. Optional throughout — the quiz is
  // fully usable for anyone who ignores it.
  const [confidences, setConfidences] = useState<
    Record<string, AnswerConfidence>
  >({});

  // Time spent per question, measured from when it was first shown to when its
  // answer was checked. Held in a ref: it changes constantly and nothing
  // renders from it mid-question, so it must not drive re-renders.
  const elapsedRef = useRef<Record<string, number>>({});
  // Started by the effect below rather than here: reading the clock during
  // render is impure. The effect runs on mount, well before any answer.
  const questionShownAtRef = useRef<number>(0);

  useEffect(() => {
    questionShownAtRef.current = Date.now();
  }, [currentIndex]);

  // Checking disables every radio and swaps the action button for a different
  // element, so whatever a keyboard user was on is unmounted or disabled and
  // the browser drops focus to <body> — outside this subtree, where none of the
  // scoped shortcuts can see it and the advertised Enter would do nothing. Each
  // step that causes that names where focus should land next, and the effect
  // moves it once the replacement controls have rendered. Only user-driven
  // steps set it, so focus is never taken from somewhere else on the page.
  const runnerRef = useRef<HTMLDivElement | null>(null);
  const pendingFocusRef = useRef<"advance" | "choices" | null>(null);

  useEffect(() => {
    const destination = pendingFocusRef.current;

    if (!destination || !runnerRef.current) {
      return;
    }

    pendingFocusRef.current = null;
    runnerRef.current
      .querySelector<HTMLButtonElement>(
        destination === "advance"
          ? "[data-quiz-advance]:not(:disabled)"
          : "[data-quiz-choice]:not(:disabled)",
      )
      ?.focus();
  });

  const askWidget = useAskWidget();

  // A confusing explanation is the moment a student most wants to ask, so it
  // hands the question straight to the chat widget rather than making them
  // retype it. Reuses the selection → ask-about-this path the summary and PDF
  // surfaces already use.
  function handleAskAboutQuestion() {
    askWidget(
      [
        `I'm reviewing a quiz question and want to understand it better.`,
        ``,
        `Question: ${question.prompt}`,
        `Correct answer: ${question.choices[question.correctChoice]}`,
        selectedChoice !== null && selectedChoice !== question.correctChoice
          ? `I answered: ${question.choices[selectedChoice]}`
          : null,
        `Given explanation: ${question.explanation}`,
      ]
        .filter((line) => line !== null)
        .join("\n"),
    );
  }

  const { question, choiceOrder } = deck[currentIndex];
  const total = deck.length;
  const wasSkipped = skippedIds.includes(question.id);
  const isLast = currentIndex === total - 1;

  // Running tally over everything checked so far. Safe to show even when
  // showCorrectAnswer is off: that setting hides the answer key, but the
  // per-question correct/incorrect verdict is shown either way, so the
  // tally reveals nothing new.
  const answered = deck.filter(
    (entry) => answers[entry.question.id] !== undefined,
  );
  const correctCount = answered.filter(
    (entry) => answers[entry.question.id] === entry.question.correctChoice,
  ).length;

  function handleCheck() {
    if (selectedChoice === null) {
      return;
    }

    // Accumulates, so a question that was skipped and returned to counts the
    // time spent on both visits.
    elapsedRef.current[question.id] =
      (elapsedRef.current[question.id] ?? 0) +
      (Date.now() - questionShownAtRef.current);

    setAnswers((previous) => ({ ...previous, [question.id]: selectedChoice }));
    setChecked(true);
    pendingFocusRef.current = "advance";
  }

  // Skipping defers rather than abandons: the question rotates to the back of
  // the deck and still has to be answered before the quiz can be finished. That
  // keeps the submitted attempt complete, which is what the server requires and
  // what keeps every recorded score comparable.
  function handleSkip() {
    setDeck((previous) => [
      ...previous.slice(0, currentIndex),
      ...previous.slice(currentIndex + 1),
      previous[currentIndex],
    ]);
    setSkippedIds((previous) =>
      previous.includes(question.id) ? previous : [...previous, question.id],
    );
    // Banked now, because the pointer does not move and so the effect keyed on
    // it will not restart the clock for the question sliding into this slot.
    elapsedRef.current[question.id] =
      (elapsedRef.current[question.id] ?? 0) +
      (Date.now() - questionShownAtRef.current);
    questionShownAtRef.current = Date.now();

    // The deck shifts left into this slot, so the pointer stays put.
    setSelectedChoice(null);
    setChecked(false);
    pendingFocusRef.current = "choices";
  }

  function handleNext(confidence: AnswerConfidence | null = null) {
    const nextConfidences = confidence
      ? { ...confidences, [question.id]: confidence }
      : confidences;

    if (confidence) {
      setConfidences(nextConfidences);
    }

    if (!isLast) {
      setCurrentIndex((previous) => previous + 1);
      setSelectedChoice(null);
      setChecked(false);
      pendingFocusRef.current = "choices";
      return;
    }

    if (practice) {
      if (onPracticeDone) {
        onPracticeDone({ ...answers, [question.id]: selectedChoice as number });
      } else {
        onExit();
      }
      return;
    }

    // The attempt is about to become server-side history, so the local
    // resume cache has nothing left to offer.
    clearQuizProgress(quizSetId);

    const formData = new FormData();
    formData.set("quizSetId", quizSetId);

    for (const entry of questions) {
      const answer = entry.id === question.id ? selectedChoice : answers[entry.id];

      if (answer !== null && answer !== undefined) {
        formData.set(`answer-${entry.id}`, String(answer));
      }

      const entryConfidence = nextConfidences[entry.id];

      if (entryConfidence) {
        formData.set(`confidence-${entry.id}`, entryConfidence);
      }

      const entryElapsed = elapsedRef.current[entry.id];

      if (entryElapsed !== undefined) {
        formData.set(`elapsed-${entry.id}`, String(Math.round(entryElapsed)));
      }
    }

    formAction(formData);
  }

  // Persist after every checked answer so a refresh or a mis-click on the exit
  // button no longer costs the attempt. Practice drills are excluded: they are
  // a short unscored detour, and saving one would offer to "resume" a drill in
  // place of the real quiz.
  useEffect(() => {
    if (practice) {
      return;
    }

    saveQuizProgress({
      quizSetId,
      questionIds: questions.map((entry) => entry.id),
      deck: deck.map((entry) => ({
        questionId: entry.question.id,
        choiceOrder: entry.choiceOrder,
      })),
      currentIndex,
      answers,
      skippedIds,
      showCorrectAnswer,
      shuffle,
      savedAt: Date.now(),
    });
  }, [
    practice,
    quizSetId,
    questions,
    deck,
    currentIndex,
    answers,
    skippedIds,
    showCorrectAnswer,
    shuffle,
  ]);

  useEffect(() => {
    onProgress?.({ deck, currentIndex, answers, skippedIds, checked });
  }, [onProgress, deck, currentIndex, answers, skippedIds, checked]);

  function handleRunnerKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (
      event.key !== "Enter" ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.shiftKey
    ) {
      return;
    }

    // Text entry and ordinary buttons keep their native Enter behavior. A
    // focused choice is the exception: after choosing, Enter advances the
    // quiz loop instead of redundantly selecting the same radio again.
    const target = event.target;

    if (
      !(target instanceof HTMLElement) ||
      target.isContentEditable ||
      ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) ||
      (target.tagName === "BUTTON" &&
        target.dataset.quizChoice === undefined)
    ) {
      return;
    }

    event.preventDefault();

    if (!checked) {
      handleCheck();
    } else if (!pending) {
      handleNext();
    }
  }

  return (
    <div
      ref={runnerRef}
      onKeyDown={handleRunnerKeyDown}
      className="mx-auto flex w-full max-w-[680px] flex-col gap-5"
    >
      {submitError ? (
        <p className="rounded-panel border border-warning/45 px-4 py-3 text-warning">{submitError}</p>
      ) : null}

      <QuizQuestionCard
        question={question}
        label={`Question ${currentIndex + 1} of ${total}`}
        meta={
          <>
            {sourceLabel ? <span>· From {sourceLabel}</span> : null}
            {wasSkipped ? <span>· Came back to this</span> : null}
            {answered.length > 0 ? (
              <span className="ml-auto font-mono">
                {correctCount}/{answered.length} correct
              </span>
            ) : null}
          </>
        }
        selectedChoice={selectedChoice}
        checked={checked}
        showCorrectAnswer={showCorrectAnswer}
        onSelect={setSelectedChoice}
        choiceOrder={choiceOrder}
        showChoiceKeys
        afterVerdict={
          // Answering correctly by guessing is a gap a score cannot show, so
          // it is asked for here and used to pick remediation flashcards.
          // Optional: the quiz works fine for anyone who ignores it.
          <div
            className="flex flex-wrap items-center gap-2"
            onKeyDown={(event) => {
              if (
                event.metaKey ||
                event.ctrlKey ||
                event.altKey ||
                event.shiftKey ||
                (event.key !== "1" && event.key !== "2")
              ) {
                return;
              }

              const confidence = event.key === "1" ? "knew" : "guessed";
              event.preventDefault();
              setConfidences((previous) => ({
                ...previous,
                [question.id]: confidence,
              }));
              event.currentTarget
                .querySelector<HTMLButtonElement>(`[data-confidence="${confidence}"]`)
                ?.focus();
            }}
          >
            <span className="text-meta text-faint">How sure were you?</span>
            {(
              [
                { value: "knew", label: "Knew it" },
                { value: "guessed", label: "Guessed" },
              ] as const
            ).map((option) => (
              <button
                key={option.value}
                type="button"
                data-confidence={option.value}
                aria-pressed={confidences[question.id] === option.value}
                onClick={() =>
                  setConfidences((previous) => ({
                    ...previous,
                    [question.id]: option.value,
                  }))
                }
                className={[
                  "h-7 rounded-full border px-2.5 text-meta transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none",
                  // Guessing is not a warning, so it gets no colour of its own.
                  confidences[question.id] === option.value
                    ? "border-border-stronger bg-active text-foreground"
                    : "border-border-strong text-muted hover:text-foreground",
                ].join(" ")}
              >
                {option.label}
              </button>
            ))}
          </div>
        }
        afterExplanation={
          // Only offered once the key is shown: the message it sends names
          // the correct answer.
          <button
            type="button"
            onClick={handleAskAboutQuestion}
            className="mt-1 inline-flex items-center gap-1.5 self-start rounded-row text-meta text-muted underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ChatIcon className="size-3.5" />
            Ask about this question
          </button>
        }
      />

      <div className="flex flex-wrap items-center gap-3">
        <span className="text-meta text-faint">
          {checked ? "" : selectedChoice === null ? "Pick one answer" : "You can change your answer until you check it"}
        </span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {!checked ? (
            <>
              {/* Nothing to rotate past on the last card. */}
              {!isLast ? (
                <Button type="button" variant="ghost" onClick={handleSkip}>
                  Skip for now
                </Button>
              ) : null}
              <Button
                type="button"
                size="lg"
                disabled={selectedChoice === null}
                onClick={handleCheck}
              >
                Check answer
              </Button>
            </>
          ) : (
            <Button
              type="button"
              size="lg"
              data-quiz-advance=""
              disabled={pending}
              // Wrapped: passing the handler directly would hand it the click
              // event as its confidence argument.
              onClick={() => handleNext()}
            >
              {pending
                ? "Submitting quiz…"
                : isLast
                  ? practice
                    ? onPracticeDone
                      ? "See results"
                      : `Finish ${practiceLabel}`
                    : "See results"
                  : "Next question"}
            </Button>
          )}
        </div>
      </div>

      <p className="hidden flex-wrap gap-4 text-label text-faint sm:flex">
        <span>
          <span className="rounded-[4px] border border-border-strong px-1.5 font-mono">A–D</span> choose
        </span>
        <span>
          <span className="rounded-[4px] border border-border-strong px-1.5 font-mono">Enter</span>{" "}
          {checked ? (isLast ? "see results" : "next question") : "check"}
        </span>
      </p>
    </div>
  );
}
