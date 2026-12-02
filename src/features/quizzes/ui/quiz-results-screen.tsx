"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { Badge } from "@/src/ui/badge";
import { Button, buttonVariants } from "@/src/ui/button";
import { Segmented } from "@/src/ui/segmented";
import { StatStrip } from "@/src/ui/stat-strip";
import { RefreshIcon } from "@/src/ui/icons";
import { formatDateTime, formatDuration } from "@/src/ui/format/dates";
import {
  generateRemediationFlashcardsAction,
  type RemediationFlashcardsFormState,
} from "@/src/features/flashcards/actions/remediation";
import { getScorePercentage } from "@/src/features/quizzes/domain/library";
import { normalizeStoredAnswers } from "@/src/features/quizzes/domain/answers";
import type { QuizSetSource } from "@/src/features/quizzes/domain/source";

type Question = {
  id: string;
  prompt: string;
  choices: string[];
  correctChoice: number;
  explanation: string;
  position: number;
};

type Attempt = {
  id: string;
  correctAnswers: number;
  totalQuestions: number;
  createdAt: Date | string;
  answers: unknown;
};

type Outcome = "correct" | "missed" | "guessed";

// Graphite: correct is the solid neutral, missed is amber (a wrong answer is a
// warning), guessed is a hollow neutral — it was answered right, so it is not
// a warning, and the outline is what sets it apart from correct. Each entry
// carries its own text colour because no one colour is readable on all three.
const outcomeFillClassName: Record<Outcome, string> = {
  correct: "bg-primary text-on-primary",
  missed: "bg-warning text-on-primary",
  guessed: "border border-border-stronger text-muted",
};

const outcomeLegend: Array<{ outcome: Outcome; label: string }> = [
  { outcome: "correct", label: "Correct" },
  { outcome: "missed", label: "Missed" },
  { outcome: "guessed", label: "Guessed" },
];

/** Score as a ring. The figure is written in the middle, so colour never carries it alone. */
function ScoreDonut({
  percentage,
  correct,
  total,
}: {
  percentage: number;
  correct: number;
  total: number;
}) {
  const radius = 50;
  const circumference = 2 * Math.PI * radius;

  return (
    <svg
      viewBox="0 0 120 120"
      className="size-32 shrink-0"
      role="img"
      aria-label={`${percentage} percent — ${correct} of ${total} correct`}
    >
      <circle
        cx="60"
        cy="60"
        r={radius}
        fill="none"
        stroke="color-mix(in srgb, var(--foreground) 10%, transparent)"
        strokeWidth="11"
      />
      <circle
        cx="60"
        cy="60"
        r={radius}
        fill="none"
        stroke="var(--primary)"
        strokeWidth="11"
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={circumference * (1 - percentage / 100)}
        transform="rotate(-90 60 60)"
      />
      <text
        x="60"
        y="58"
        textAnchor="middle"
        className="fill-foreground font-serif text-[30px]"
      >
        {percentage}%
      </text>
      <text
        x="60"
        y="78"
        textAnchor="middle"
        className="fill-muted text-[11px] font-semibold tracking-[0.1em]"
      >
        {correct} / {total}
      </text>
    </svg>
  );
}

type QuizResultsScreenProps = {
  quizSet: { id: string; questions: Question[] };
  attempt: Attempt;
  source: QuizSetSource | null;
  onRetake: () => void;
  onDrill: () => void;
  onOpenHistory: () => void;
};

export function QuizResultsScreen({
  quizSet,
  attempt,
  source,
  onRetake,
  onDrill,
  onOpenHistory,
}: QuizResultsScreenProps) {
  const [reviewFilter, setReviewFilter] = useState<"all" | "missed">("all");

  const [remediationState, remediationFormAction, remediationPending] =
    useActionState<RemediationFlashcardsFormState, FormData>(
      generateRemediationFlashcardsAction,
      {},
    );

  const answerMap = normalizeStoredAnswers(attempt.answers);
  const percentage = getScorePercentage(
    attempt.correctAnswers,
    attempt.totalQuestions,
  );

  const outcomes = quizSet.questions.map((question): Outcome => {
    const answer = answerMap[question.id];

    if (answer?.choice !== question.correctChoice) {
      return "missed";
    }

    // Right, but the student said they guessed — worth drilling even though
    // the score counted it.
    return answer.confidence === "guessed" ? "guessed" : "correct";
  });

  const missedCount = outcomes.filter((outcome) => outcome === "missed").length;
  const guessedCount = outcomes.filter((outcome) => outcome === "guessed").length;
  // Everything worth another look, kept in question order.
  const weakQuestions = quizSet.questions.filter(
    (_, index) => outcomes[index] !== "correct",
  );

  const timedAnswers = Object.values(answerMap).filter(
    (answer) => answer.elapsedMs !== null,
  );
  const totalElapsedMs = timedAnswers.reduce(
    (sum, answer) => sum + (answer.elapsedMs ?? 0),
    0,
  );

  const reviewQuestions =
    reviewFilter === "all"
      ? quizSet.questions
      : quizSet.questions.filter((_, index) => outcomes[index] !== "correct");

  return (
    <div className="grid gap-6">
      <div className="grid gap-5 xl:grid-cols-[1.1fr_1fr] xl:items-stretch">
        <div className="flex flex-wrap items-center gap-7 rounded-[28px] border border-primary/25 bg-primary/10 p-7">
          <ScoreDonut
            percentage={percentage}
            correct={attempt.correctAnswers}
            total={attempt.totalQuestions}
          />
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary">
              Latest score
            </p>
            <h1 className="mt-2.5 text-wrap-balance text-2xl leading-snug">
              {attempt.correctAnswers} correct out of {attempt.totalQuestions}
            </h1>
            <p className="mt-2.5 text-sm leading-7 text-muted">
              {missedCount > 0 ? `${missedCount} to review. ` : ""}
              {guessedCount > 0
                ? `${guessedCount} you got right by guessing.`
                : ""}
              {missedCount === 0 && guessedCount === 0
                ? "Nothing left to review."
                : ""}
            </p>
            <p className="mt-3 text-sm leading-7 text-muted">
              Submitted {formatDateTime(attempt.createdAt)}
              {timedAnswers.length > 0 ? (
                <>
                  <br />
                  Took {formatDuration(totalElapsedMs)}, averaging{" "}
                  {formatDuration(totalElapsedMs / timedAnswers.length)} a
                  question
                </>
              ) : null}
            </p>
          </div>
        </div>

        <div className="flex flex-col overflow-hidden rounded-[28px] border border-border bg-surface shadow-[var(--shadow-soft)]">
          <StatStrip
            className="rounded-none border-x-0 border-t-0"
            stats={[
              {
                label: "Correct",
                tone: "success",
                value: attempt.correctAnswers,
              },
              { label: "Needs review", tone: "error", value: missedCount },
              { label: "Guessed right", value: guessedCount },
            ]}
          />
          <div className="flex-1 px-5 py-5">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
              Per-question outcome
            </p>
            <ol className="mt-4 flex flex-wrap gap-1.5">
              {outcomes.map((outcome, index) => (
                <li
                  key={quizSet.questions[index].id}
                  title={`Question ${index + 1}: ${outcome}`}
                  className={[
                    "flex h-8 min-w-8 items-center justify-center rounded-[9px] px-1.5 text-[11px] font-semibold",
                    outcomeFillClassName[outcome],
                  ].join(" ")}
                >
                  {index + 1}
                </li>
              ))}
            </ol>
            <ul className="mt-4 flex flex-wrap gap-4 text-xs text-muted">
              {outcomeLegend.map((entry) => (
                <li key={entry.outcome} className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden
                    className={[
                      "size-2.5 rounded-[3px]",
                      outcomeFillClassName[entry.outcome],
                    ].join(" ")}
                  />
                  {entry.label}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>

      {remediationState.message ? (
        <p className="rounded-2xl border border-error/15 bg-error/10 px-4 py-3 text-sm text-error">
          {remediationState.message}
        </p>
      ) : null}

      <div className="flex flex-wrap gap-3 rounded-[24px] border border-border bg-surface/70 px-5 py-4">
        <Button type="button" onClick={onRetake}>
          <RefreshIcon className="size-4" />
          Retake quiz
        </Button>
        {weakQuestions.length > 0 ? (
          <>
            {/* The drill runs entirely client-side over questions already
                loaded, so a collection quiz can use it too. */}
            <Button type="button" variant="secondary" onClick={onDrill}>
              Drill the {weakQuestions.length} worth another look
            </Button>
            {/*
              Remediation cards are appended to the source document's own deck,
              and a deck is still strictly one-per-document — so a collection
              quiz has nowhere to put them. The server action enforces the
              same rule.
            */}
            {source?.kind === "document" ? (
              <form action={remediationFormAction}>
                <input type="hidden" name="attemptId" value={attempt.id} />
                <Button type="submit" variant="secondary" disabled={remediationPending}>
                  {remediationPending
                    ? "Making flashcards..."
                    : `Make flashcards from ${weakQuestions.length} weak question${
                        weakQuestions.length === 1 ? "" : "s"
                      }`}
                </Button>
              </form>
            ) : null}
          </>
        ) : null}
        {source ? (
          <Link href={source.href} className={buttonVariants({ variant: "secondary" })}>
            {source.kind === "collection" ? "Back to documents" : "Back to document"}
          </Link>
        ) : null}
        <Button type="button" variant="ghost" onClick={onOpenHistory}>
          Attempt history
        </Button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-4">
        <h2 className="text-2xl">Review answers</h2>
        <Segmented
          label="Which answers to review"
          options={[
            { value: "all", label: `All ${quizSet.questions.length}` },
            { value: "missed", label: `Needs review ${missedCount + guessedCount}` },
          ]}
          value={reviewFilter}
          onChange={setReviewFilter}
        />
      </div>

      <div className="grid gap-4">
        {reviewQuestions.map((question) => {
          const answer = answerMap[question.id];
          const selectedChoice = answer?.choice;
          const outcome =
            outcomes[quizSet.questions.findIndex((entry) => entry.id === question.id)];

          return (
            <article
              key={question.id}
              className="overflow-hidden rounded-[28px] border border-border bg-surface"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-6 py-4">
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
                  Question {question.position + 1}
                  {answer?.elapsedMs != null
                    ? ` · ${formatDuration(answer.elapsedMs)}`
                    : ""}
                </p>
                <Badge
                  size="sm"
                  tone={
                    outcome === "correct"
                      ? "success"
                      : outcome === "guessed"
                        ? "warning"
                        : "error"
                  }
                >
                  {outcome === "correct"
                    ? "Correct"
                    : outcome === "guessed"
                      ? "Guessed right"
                      : "Needs review"}
                </Badge>
              </div>

              <div className="px-6 py-6">
                <p className="text-wrap-balance font-serif text-xl leading-relaxed text-foreground">
                  {question.prompt}
                </p>

                <div className="mt-5 grid gap-2.5">
                  {question.choices.map((choice, index) => {
                    const isSelected = selectedChoice === index;
                    const isCorrect = question.correctChoice === index;

                    return (
                      <div
                        key={`${question.id}-${index}`}
                        className={[
                          "flex flex-wrap items-center justify-between gap-3 rounded-[18px] border px-4 py-3.5 text-sm leading-7",
                          isCorrect
                            ? "border-success/40 bg-success/10"
                            : isSelected
                              ? "border-error/40 bg-error/10"
                              : "border-border bg-background/50",
                        ].join(" ")}
                      >
                        <span className="font-medium text-foreground">{choice}</span>
                        {isCorrect ? (
                          <span className="text-xs font-semibold uppercase tracking-[0.14em] text-success">
                            Correct answer
                          </span>
                        ) : null}
                        {isSelected && !isCorrect ? (
                          <span className="text-xs font-semibold uppercase tracking-[0.14em] text-error">
                            Your answer
                          </span>
                        ) : null}
                      </div>
                    );
                  })}
                </div>

                <div className="mt-5 rounded-[18px] border border-border bg-background/60 px-5 py-4">
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
                    Explanation
                  </p>
                  <p className="mt-2.5 text-sm leading-7 text-foreground">
                    {question.explanation}
                  </p>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
