"use client";

import { Button } from "@/src/ui/button";

// Standard mode: the whole quiz on one page, graded on submit. No keyboard
// loop and no per-question timing — those belong to answering one at a time,
// which is what flashcard mode is for.

type Question = {
  id: string;
  prompt: string;
  choices: string[];
  position: number;
};

type QuizStandardRunProps = {
  quizSetId: string;
  quizTitle: string;
  questions: Question[];
  formAction: (payload: FormData) => void;
  pending: boolean;
  submitError?: string | undefined;
  onExit: () => void;
};

export function QuizStandardRun({
  quizSetId,
  quizTitle,
  questions,
  formAction,
  pending,
  submitError,
  onExit,
}: QuizStandardRunProps) {
  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[24px] border border-border bg-surface/70 px-5 py-4">
        <p className="text-sm font-semibold text-foreground">
          {questions.length} questions · answer them all, then submit
        </p>
        <div className="flex flex-wrap items-center gap-4">
          <span className="text-sm text-muted">{quizTitle}</span>
          <button
            type="button"
            onClick={onExit}
            className="rounded-lg px-2 py-1 text-sm font-semibold text-muted transition hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Change quiz mode
          </button>
        </div>
      </div>

      <form action={formAction} className="mx-auto grid w-full max-w-[800px] gap-5">
        <input type="hidden" name="quizSetId" value={quizSetId} />

        {submitError ? (
          <p className="rounded-2xl border border-error/15 bg-error/10 px-4 py-3 text-sm text-error">
            {submitError}
          </p>
        ) : null}

        {questions.map((question) => (
          <fieldset
            key={question.id}
            className="rounded-[28px] border border-border bg-surface p-7 shadow-[var(--shadow-soft)]"
          >
            <legend className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
              Question {question.position + 1}
            </legend>
            <p className="mt-3 text-wrap-balance font-serif text-xl leading-snug text-foreground">
              {question.prompt}
            </p>
            <div className="mt-5 grid gap-2.5">
              {question.choices.map((choice, index) => {
                const inputId = `${question.id}-${index}`;

                return (
                  <label
                    key={inputId}
                    htmlFor={inputId}
                    className="flex cursor-pointer items-start gap-3 rounded-[18px] border border-border bg-background/60 px-5 py-4 text-[15px] leading-6 text-foreground transition hover:border-primary/35 hover:bg-primary/5"
                  >
                    <input
                      id={inputId}
                      type="radio"
                      name={`answer-${question.id}`}
                      value={index}
                      className="mt-1 size-4 border-border text-primary focus:ring-primary"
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
        </div>
      </form>
    </div>
  );
}
