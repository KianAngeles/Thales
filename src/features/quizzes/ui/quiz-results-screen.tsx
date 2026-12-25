"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { Button, buttonVariants } from "@/src/ui/button";
import { formatDateTime, formatDuration } from "@/src/ui/format/dates";
import {
  FormMessage,
  PricedSubmitButton,
  usePricedAction,
} from "@/src/features/documents/ui/priced-form";
import { generateRemediationFlashcardsAction } from "@/src/features/flashcards/actions/remediation";
import type { MissedCardsOffer } from "@/src/features/flashcards/domain/missed-cards";
import type { StoredAnswer } from "@/src/features/quizzes/domain/answers";
import { useUsage } from "@/src/features/usage/ui/usage-context";

type Question = {
  id: string;
  prompt: string;
  choices: string[];
  correctChoice: number;
  explanation: string;
};

type Outcome = "correct" | "missed" | "guessed";

/**
 * The end of a quiz, saved or practice: the score, how it compares with the
 * last attempt, every question marked right or wrong with the correct answer
 * and why, then Retake, Practice what I missed, and Back to Study.
 *
 * Explanations are always shown here. With "Reveal answers as you go" off,
 * this is the first place they appear.
 */
export function QuizResultsScreen({
  questions,
  answers,
  sourceLabel,
  previousScore,
  saved,
  submittedAt,
  attemptId,
  missedCards,
  provenance,
  onRetake,
  onPractice,
  onOpenHistory,
}: {
  questions: Question[];
  answers: Record<string, StoredAnswer | undefined>;
  sourceLabel: string | null;
  /** The previous scored attempt, or null when this is the first. */
  previousScore: number | null;
  /** False for a practice run, which is graded here and never stored. */
  saved: boolean;
  submittedAt?: Date | string;
  attemptId?: string;
  /**
   * Worked out on the server, which leaves out a question the attempt never
   * asked. Null for a practice run and for a collection's quiz: the cards go
   * into the source document's deck.
   */
  missedCards: MissedCardsOffer | null;
  /** Who wrote the questions, and any fallback or unverified-key label. */
  provenance?: ReactNode;
  onRetake: () => void;
  /** Practise the missed and guessed questions; absent when there are none. */
  onPractice?: () => void;
  onOpenHistory?: () => void;
}) {
  const cardsForm = usePricedAction(
    generateRemediationFlashcardsAction,
    { cards: missedCards?.price ?? 0 },
    "cards",
  );
  const { usage } = useUsage();

  const outcomes = questions.map((question): Outcome => {
    const answer = answers[question.id];

    if (answer?.choice !== question.correctChoice) {
      return "missed";
    }

    // Right, but the student said they guessed: worth another look even
    // though the score counted it.
    return answer.confidence === "guessed" ? "guessed" : "correct";
  });

  const correct = outcomes.filter((outcome) => outcome !== "missed").length;
  const total = questions.length;
  const score = total > 0 ? Math.round((correct / total) * 100) : 0;
  const weakCount = outcomes.filter((outcome) => outcome !== "correct").length;
  const timed = Object.values(answers).filter((answer): answer is StoredAnswer => answer?.elapsedMs != null);
  const totalMs = timed.reduce((sum, answer) => sum + (answer.elapsedMs ?? 0), 0);

  return (
    <div className="mx-auto flex w-full max-w-[720px] flex-col gap-[22px]">
      <div className="flex flex-wrap items-end justify-between gap-5">
        <div className="flex flex-col gap-1">
          <span className="text-meta text-faint">{saved ? "Quiz complete" : "Practice run · not saved to your history"}</span>
          <p className="flex flex-wrap items-baseline gap-3">
            <span className="font-mono text-[56px] leading-none font-medium tracking-[-0.03em]">{score}%</span>
            <span className="text-[15px] text-muted">
              {correct} of {total} correct
            </span>
          </p>
        </div>
        {saved ? (
          <div className="flex flex-col items-start gap-0.5 sm:items-end">
            <span className="font-mono text-[15px]">
              {previousScore === null ? `${score}%` : `${previousScore}% → ${score}%`}
            </span>
            <span className="text-label text-faint">
              {previousScore === null ? "your first attempt" : "vs your last attempt"}
            </span>
          </div>
        ) : null}
      </div>

      {saved && (submittedAt || timed.length > 0) ? (
        <p className="text-meta text-faint">
          {submittedAt ? `Submitted ${formatDateTime(submittedAt)}` : ""}
          {timed.length > 0
            ? `${submittedAt ? " · " : ""}took ${formatDuration(totalMs)}, about ${formatDuration(totalMs / timed.length)} a question`
            : ""}
        </p>
      ) : null}

      <ol className="overflow-hidden rounded-panel border border-border" aria-label="Your answers">
        {questions.map((question, index) => {
          const outcome = outcomes[index];
          const answer = answers[question.id];
          const right = question.choices[question.correctChoice];

          return (
            <li key={question.id} className={["flex items-start gap-3.5 px-4 py-3.5", index === 0 ? "" : "border-t border-border"].join(" ")}>
              <span
                aria-hidden="true"
                className={[
                  "flex size-6 shrink-0 items-center justify-center rounded-row text-meta font-semibold",
                  outcome === "missed"
                    ? "border border-warning/60 text-warning"
                    : outcome === "guessed"
                      ? "border border-border-stronger text-muted"
                      : "bg-primary text-on-primary",
                ].join(" ")}
              >
                {outcome === "missed" ? "✕" : "✓"}
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-[3px]">
                <span className="font-medium">
                  <span className="sr-only">{outcome === "missed" ? "Missed: " : outcome === "guessed" ? "Right, guessed: " : "Correct: "}</span>
                  {question.prompt}
                </span>
                <span className="text-meta text-muted">
                  {outcome === "missed"
                    ? `Answer: ${right}${sourceLabel ? ` · from ${sourceLabel}` : ""}${
                        answer ? ` · you chose ${question.choices[answer.choice] ?? "nothing"}` : ""
                      }`
                    : outcome === "guessed"
                      ? `Correct, but you guessed · ${right}`
                      : `Correct · ${right}`}
                </span>
                <span className="text-meta leading-relaxed text-faint">{question.explanation}</span>
              </div>
            </li>
          );
        })}
      </ol>

      <FormMessage>{cardsForm.message}</FormMessage>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" onClick={onRetake}>
          Retake quiz
        </Button>
        {onPractice && weakCount > 0 ? (
          <Button type="button" variant="secondary" onClick={onPractice}>
            Practice what I missed
          </Button>
        ) : null}
        {saved && missedCards && attemptId ? (
          <form action={cardsForm.formAction} className="min-w-0 space-y-1">
            <input type="hidden" name="attemptId" value={attemptId} />
            <input type="hidden" name="quotedCredits" value={cardsForm.price} />
            <PricedSubmitButton
              form={cardsForm}
              label={`Make flashcards from ${missedCards.count}`}
              pendingLabel="Making flashcards…"
              variant="ghost"
              size="md"
              creditsLeft={usage?.remainingCredits}
            />
          </form>
        ) : null}
        {onOpenHistory ? (
          <Button type="button" variant="ghost" onClick={onOpenHistory}>
            All attempts
          </Button>
        ) : null}
        <Link href="/study" className={buttonVariants({ variant: "ghost", className: "ml-auto text-muted" })}>
          Back to Study
        </Link>
      </div>

      {provenance}
    </div>
  );
}
