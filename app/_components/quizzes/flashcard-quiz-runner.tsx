"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/app/_components/ui/button";
import { useAskWidget } from "@/app/_components/chat-widget/ask-widget-context";
import type { AnswerConfidence } from "@/app/_lib/quiz-answers";
import {
  clearQuizProgress,
  saveQuizProgress,
  type SavedQuizProgress,
} from "@/app/_lib/quiz-progress";

const kbdClassName =
  "inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-lg border border-border bg-background/70 px-1.5 font-mono text-xs font-semibold text-muted";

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
type DeckEntry = {
  question: FlashcardQuestion;
  choiceOrder: number[];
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
  progress: SavedQuizProgress,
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

  return deck.length === questions.length ? deck : null;
}

function buildDeck(questions: FlashcardQuestion[], shuffle: boolean): DeckEntry[] {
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
  exitLabel?: string;
  /** What a practice run is called on its finish button. */
  practiceLabel?: string;
  /** Caps the deck, for a short practice run over part of the set. */
  limit?: number;
  initialProgress?: SavedQuizProgress | null;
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
  exitLabel = "Change quiz mode",
  practiceLabel = "practice run",
  limit,
  initialProgress = null,
}: FlashcardQuizRunnerProps) {
  // Shuffled once when the runner mounts, which only happens after the user
  // starts the quiz — so the random order is never part of a server render
  // and cannot cause a hydration mismatch. A resumed attempt keeps the deck it
  // was already using.
  // Resolved together: a save that cannot rebuild its deck is discarded whole,
  // rather than resuming at an index and answer set the fresh deck never had.
  const [initialState] = useState(() => {
    const restoredDeck = initialProgress
      ? restoreDeck(questions, initialProgress)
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
  // With shuffle on, the stored position is hidden, so the header row exists
  // only when something actually occupies it.
  const hasCardHeader = !shuffle || wasSkipped;
  const isLast = currentIndex === total - 1;
  const isCorrect = checked && selectedChoice === question.correctChoice;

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
      return;
    }

    if (practice) {
      onExit();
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

  // Drilling one question at a time is a keyboard loop: pick, check, advance.
  // Digits map to what is on screen, so they follow the shuffled order rather
  // than the stored one. Deliberately re-subscribed every render: the listener
  // closes over checked/pending/choiceOrder, and a dep array listing them plus
  // the two handlers would change every render anyway.
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }

      // Other surfaces on the page (the chat widget) have text fields —
      // never swallow a keystroke meant for one.
      const target = event.target as HTMLElement | null;

      if (
        target?.isContentEditable ||
        (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
      ) {
        return;
      }

      if (event.key === "Enter") {
        // Buttons activate on Enter natively, which is already right for the
        // exit and check/next buttons — leave those alone. A focused choice
        // button is the exception: its native activation only re-selects the
        // choice, so Enter would appear to do nothing. Take that one over and
        // preventDefault to suppress the duplicate click.
        if (target?.tagName === "BUTTON" && target.dataset.quizChoice === undefined) {
          return;
        }

        event.preventDefault();

        if (!checked) {
          handleCheck();
        } else if (!pending) {
          handleNext();
        }

        return;
      }

      // Once an answer is checked the choices are locked, which frees the
      // digits to record how sure the student was.
      if (checked) {
        if (event.key === "1" || event.key === "2") {
          event.preventDefault();
          setConfidences((previous) => ({
            ...previous,
            [question.id]: event.key === "1" ? "knew" : "guessed",
          }));
        }

        return;
      }

      // Arrow keys are the expected way to move within a radiogroup.
      if (["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft"].includes(event.key)) {
        event.preventDefault();

        const step =
          event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : -1;
        const currentDisplayIndex =
          selectedChoice === null ? -1 : choiceOrder.indexOf(selectedChoice);

        // From nothing selected, Down picks the first and Up the last.
        const nextDisplayIndex =
          currentDisplayIndex === -1
            ? step === 1
              ? 0
              : choiceOrder.length - 1
            : (currentDisplayIndex + step + choiceOrder.length) % choiceOrder.length;

        setSelectedChoice(choiceOrder[nextDisplayIndex]);
        return;
      }

      const digit = Number.parseInt(event.key, 10);

      if (Number.isInteger(digit) && digit >= 1 && digit <= choiceOrder.length) {
        event.preventDefault();
        setSelectedChoice(choiceOrder[digit - 1]);
      }
    }

    window.addEventListener("keydown", handleKeyDown);

    return () => window.removeEventListener("keydown", handleKeyDown);
  });

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm font-semibold text-foreground">
            Question {currentIndex + 1} of {total}
          </p>
          {answered.length > 0 ? (
            <span className="rounded-full border border-border bg-surface px-3 py-1 text-xs font-semibold uppercase tracking-[0.16em] text-muted">
              {correctCount}/{answered.length} correct
            </span>
          ) : null}
        </div>
        <button
          type="button"
          onClick={onExit}
          className="text-sm font-semibold text-muted hover:text-foreground"
        >
          {exitLabel}
        </button>
      </div>

      <div className="h-1.5 overflow-hidden rounded-full bg-surface">
        <div
          className="h-full rounded-full bg-primary transition-[width]"
          style={{ width: `${((currentIndex + (checked ? 1 : 0)) / total) * 100}%` }}
        />
      </div>

      {submitError ? (
        <div className="rounded-2xl border border-error/15 bg-error/10 px-4 py-3 text-sm text-error">
          {submitError}
        </div>
      ) : null}

      <div className="rounded-[28px] border border-border bg-background/70 p-6">
        {/* With shuffle on, the stored position would jump around and only
            confuse — the "Question N of M" counter above already tracks
            progress through the shuffled deck. */}
        {hasCardHeader ? (
          <div className="flex flex-wrap items-center gap-3">
            {!shuffle ? (
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
                Question {question.position + 1}
              </p>
            ) : null}
            {wasSkipped ? (
              <span className="rounded-full border border-border bg-surface px-3 py-1 text-xs font-semibold uppercase tracking-[0.16em] text-muted">
                Came back to this
              </span>
            ) : null}
          </div>
        ) : null}
        <p
          className={[
            "text-xl leading-8 text-foreground",
            hasCardHeader ? "mt-4" : "",
          ].join(" ")}
        >
          {question.prompt}
        </p>

        {/* Single-select from a list of options is a radiogroup; as plain
            buttons a screen reader announced four unrelated controls and never
            said which was chosen. */}
        <div
          role="radiogroup"
          aria-label={question.prompt}
          className="mt-5 grid gap-3"
        >
          {choiceOrder.map((index, displayIndex) => {
            const choice = question.choices[index];
            const isSelected = selectedChoice === index;
            const isCorrectChoice = question.correctChoice === index;

            // Before checking: only the user's tentative pick is highlighted.
            // After checking: reveal styling depends on showCorrectAnswer —
            // with it on, the correct choice is always shown; with it off,
            // only the user's own pick is colored so the answer key stays hidden.
            let toneClassName = "border-border bg-surface text-muted hover:border-primary/20 hover:bg-surface-strong/80";

            if (!checked && isSelected) {
              toneClassName = "border-primary/30 bg-primary/10 text-foreground";
            } else if (checked && showCorrectAnswer && isCorrectChoice) {
              toneClassName = "border-success/15 bg-success/10 text-foreground";
            } else if (checked && isSelected) {
              toneClassName = isCorrect
                ? "border-success/15 bg-success/10 text-foreground"
                : "border-error/15 bg-error/10 text-foreground";
            }

            return (
              <button
                key={`${question.id}-${index}`}
                type="button"
                role="radio"
                aria-checked={isSelected}
                // Roving tabindex: Tab reaches the group once, arrows move
                // within it. With nothing picked yet the first option is the
                // way in.
                tabIndex={
                  isSelected || (selectedChoice === null && displayIndex === 0)
                    ? 0
                    : -1
                }
                data-quiz-choice=""
                disabled={checked}
                onClick={() => setSelectedChoice(index)}
                className={[
                  "rounded-[22px] border px-4 py-4 text-left text-sm leading-7 transition disabled:cursor-default",
                  toneClassName,
                ].join(" ")}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="flex items-center gap-3">
                    <span aria-hidden className={kbdClassName}>
                      {displayIndex + 1}
                    </span>
                    <span className="font-semibold text-foreground">{choice}</span>
                  </span>
                  {checked && showCorrectAnswer && isCorrectChoice ? (
                    <span className="text-xs font-semibold uppercase tracking-[0.16em] text-success">
                      Correct answer
                    </span>
                  ) : null}
                  {checked && isSelected && !isCorrectChoice ? (
                    <span className="text-xs font-semibold uppercase tracking-[0.16em] text-error">
                      Your answer
                    </span>
                  ) : null}
                </div>
              </button>
            );
          })}
        </div>

        {/* The verdict is otherwise carried by colour and a badge that appears
            silently, so it is announced. */}
        <div role="status" aria-live="polite" className="sr-only">
          {checked
            ? `${isCorrect ? "Correct" : "Incorrect"}. ${
                showCorrectAnswer
                  ? `The correct answer is ${question.choices[question.correctChoice]}. ${question.explanation}`
                  : ""
              }`
            : ""}
        </div>

        {checked ? (
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <span
              className={[
                "rounded-full border px-3 py-1 text-xs font-semibold uppercase tracking-[0.16em]",
                isCorrect
                  ? "border-success/15 bg-success/10 text-success"
                  : "border-error/15 bg-error/10 text-error",
              ].join(" ")}
            >
              {isCorrect ? "Correct" : "Needs review"}
            </span>

            {/* Answering correctly by guessing is a gap a score cannot show, so
                it is asked for here and used to pick remediation flashcards.
                Optional — the quiz works fine for anyone who ignores it. */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted">How sure were you?</span>
              {(
                [
                  { value: "knew", label: "Knew it", key: "1" },
                  { value: "guessed", label: "Guessed", key: "2" },
                ] as const
              ).map((option) => (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={confidences[question.id] === option.value}
                  onClick={() =>
                    setConfidences((previous) => ({
                      ...previous,
                      [question.id]: option.value,
                    }))
                  }
                  className={[
                    "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition",
                    confidences[question.id] === option.value
                      ? "border-primary/30 bg-primary/10 text-foreground"
                      : "border-border bg-surface text-muted hover:text-foreground",
                  ].join(" ")}
                >
                  <span aria-hidden className={kbdClassName}>
                    {option.key}
                  </span>
                  {option.label}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {checked && showCorrectAnswer ? (
          <div className="mt-5 rounded-[22px] border border-border bg-surface px-4 py-4">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
              Explanation
            </p>
            <p className="mt-3 text-sm leading-7 text-foreground">
              {question.explanation}
            </p>
            {/* Only offered once the key is revealed: the message it sends
                names the correct answer, so showing it while the answer is
                deliberately hidden would give the game away. */}
            <button
              type="button"
              onClick={handleAskAboutQuestion}
              className="mt-4 text-sm font-semibold text-primary hover:underline"
            >
              Ask about this question
            </button>
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        {!checked ? (
          <>
            <Button
              type="button"
              size="lg"
              disabled={selectedChoice === null}
              onClick={handleCheck}
            >
              Check answer
            </Button>
            {/* Nothing to rotate past on the last card — everything else is
                already answered, so this one has to be dealt with now. */}
            {!isLast ? (
              <button
                type="button"
                onClick={handleSkip}
                className="inline-flex h-12 items-center justify-center rounded-full border border-border bg-surface px-6 text-sm font-semibold text-foreground hover:bg-surface-strong"
              >
                Skip for now
              </button>
            ) : null}
          </>
        ) : (
          <Button
            type="button"
            size="lg"
            disabled={pending}
            // Wrapped: passing the handler directly would hand it the click
            // event as its confidence argument.
            onClick={() => handleNext()}
          >
            {pending
              ? "Submitting quiz..."
              : isLast
                ? practice
                  ? `Finish ${practiceLabel}`
                  : "Finish quiz"
                : "Next question"}
          </Button>
        )}

        <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
          {!checked ? (
            <>
              <span className={kbdClassName}>1</span>
              {choiceOrder.length > 1 ? (
                <>
                  <span>–</span>
                  <span className={kbdClassName}>{choiceOrder.length}</span>
                </>
              ) : null}
              <span>to choose,</span>
            </>
          ) : null}
          <span className={kbdClassName}>Enter</span>
          <span>
            {!checked
              ? "to check"
              : isLast
                ? practice
                  ? `to finish the ${practiceLabel}`
                  : "to finish the quiz"
                : "for the next question"}
          </span>
        </p>
      </div>
    </div>
  );
}
