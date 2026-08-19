"use client";

import { useActionState } from "react";
import {
  createQuizQuestionAction,
  deleteQuizQuestionAction,
  updateQuizQuestionAction,
  type QuizQuestionEditFormState,
} from "@/app/_actions/quizzes";
import { Button } from "@/app/_components/ui/button";
import { Input } from "@/app/_components/ui/input";
import { Textarea } from "@/app/_components/ui/textarea";
import { useOpenUntilSaved } from "@/app/_lib/hooks/use-open-until-saved";

// Correcting a quiz by hand — the missing half of the "unverified answer key"
// warning a fallback-written quiz carries. Until now the only way to act on
// that warning was to regenerate, which clears every saved attempt along with
// the key it was warning about.

/** What the generator writes, and so what a hand-written question needs. */
const NEW_QUESTION_CHOICE_COUNT = 4;

export type EditableQuizQuestion = {
  id: string;
  prompt: string;
  choices: string[];
  correctChoice: number;
  explanation: string;
  position: number;
  editedAt: Date | string | null;
};

const fieldLabelClassName =
  "text-xs font-semibold uppercase tracking-[0.16em] text-muted";

function FieldError({ message }: { message?: string }) {
  if (!message) {
    return null;
  }

  return <p className="mt-2 text-sm text-error">{message}</p>;
}

function FormError({ message }: { message?: string }) {
  if (!message) {
    return null;
  }

  return (
    <div className="rounded-2xl border border-error/15 bg-error/10 px-4 py-3 text-sm text-error">
      {message}
    </div>
  );
}

/**
 * The whole question, shared by the edit and add forms.
 *
 * The choice count is fixed by the caller rather than editable: a saved
 * attempt stores the choice it picked as an index into this array, so a
 * shorter list would strand answers that every review surface indexes with.
 */
function QuizQuestionFields({
  state,
  choiceCount,
  question,
}: {
  state: QuizQuestionEditFormState;
  choiceCount: number;
  question?: EditableQuizQuestion;
}) {
  return (
    <>
      <label className="block space-y-2">
        <span className={fieldLabelClassName}>Question</span>
        <Textarea
          name="prompt"
          defaultValue={question?.prompt}
          required
          rows={2}
          className="min-h-[88px]"
          placeholder="What is being asked?"
        />
        <FieldError message={state.fieldErrors?.prompt} />
      </label>

      <fieldset className="space-y-3">
        <legend className={fieldLabelClassName}>
          Answer choices — select the correct one
        </legend>

        {Array.from({ length: choiceCount }, (_, index) => (
          <div key={index} className="flex items-center gap-3">
            <input
              type="radio"
              name="correctChoice"
              value={index}
              required
              defaultChecked={
                question
                  ? question.correctChoice === index
                  : // A new question needs a key from the start; the first
                    // choice is a starting point, not an answer.
                    index === 0
              }
              aria-label={`Choice ${index + 1} is the correct answer`}
              className="size-5 shrink-0 accent-[var(--primary)]"
            />
            <Input
              name={`choice-${index}`}
              defaultValue={question?.choices[index]}
              required
              aria-label={`Choice ${index + 1}`}
              placeholder={`Choice ${index + 1}`}
            />
          </div>
        ))}

        <FieldError message={state.fieldErrors?.choices} />
        <FieldError message={state.fieldErrors?.correctChoice} />
      </fieldset>

      <label className="block space-y-2">
        <span className={fieldLabelClassName}>Explanation</span>
        <Textarea
          name="explanation"
          defaultValue={question?.explanation}
          required
          rows={3}
          className="min-h-[120px]"
          placeholder="Why is that the right answer?"
        />
        <FieldError message={state.fieldErrors?.explanation} />
      </label>
    </>
  );
}

function DeleteQuestionForm({ questionId }: { questionId: string }) {
  const [state, formAction, pending] = useActionState<
    QuizQuestionEditFormState,
    FormData
  >(deleteQuizQuestionAction, {});

  return (
    <form
      action={formAction}
      onSubmit={(event) => {
        if (
          !window.confirm(
            "Delete this question? Past attempts keep the score they were given.",
          )
        ) {
          event.preventDefault();
        }
      }}
    >
      <input type="hidden" name="questionId" value={questionId} />
      <Button type="submit" variant="danger" size="sm" disabled={pending}>
        {pending ? "Deleting..." : "Delete"}
      </Button>
      <FormError message={state.message} />
    </form>
  );
}

function QuestionRow({
  question,
  index,
}: {
  question: EditableQuizQuestion;
  index: number;
}) {
  const [state, formAction, pending] = useActionState<
    QuizQuestionEditFormState,
    FormData
  >(updateQuizQuestionAction, {});
  const [editing, setEditing] = useOpenUntilSaved(state);

  return (
    <li className="rounded-[28px] border border-border bg-background/70 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className={fieldLabelClassName}>Question {index + 1}</p>
        {question.editedAt ? (
          <span className="rounded-full border border-primary/25 bg-primary/10 px-3 py-1 text-xs font-semibold uppercase tracking-[0.16em] text-primary">
            Checked by you
          </span>
        ) : null}
      </div>

      {editing ? (
        <form action={formAction} className="mt-5 grid gap-4">
          <input type="hidden" name="questionId" value={question.id} />

          <FormError message={state.message} />

          <QuizQuestionFields
            state={state}
            choiceCount={question.choices.length}
            question={question}
          />

          <div className="flex flex-wrap gap-3">
            <Button type="submit" size="sm" disabled={pending}>
              {pending ? "Saving..." : "Save question"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setEditing(false)}
            >
              Cancel
            </Button>
            <p className="self-center text-xs leading-6 text-muted">
              Changing the correct answer re-scores your saved attempts.
            </p>
          </div>
        </form>
      ) : (
        <>
          <p className="mt-4 text-lg leading-8 text-foreground">
            {question.prompt}
          </p>

          <ul className="mt-4 grid gap-2">
            {question.choices.map((choice, choiceIndex) => {
              const isCorrect = choiceIndex === question.correctChoice;

              return (
                <li
                  key={`${question.id}-${choiceIndex}`}
                  className={[
                    "flex flex-wrap items-center justify-between gap-3 rounded-[22px] border px-4 py-3 text-sm leading-7",
                    isCorrect
                      ? "border-success/15 bg-success/10 text-foreground"
                      : "border-border bg-surface text-muted",
                  ].join(" ")}
                >
                  <span>{choice}</span>
                  {isCorrect ? (
                    <span className="text-xs font-semibold uppercase tracking-[0.16em] text-success">
                      Answer key
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>

          <p className="mt-4 text-sm leading-7 text-muted">
            {question.explanation}
          </p>

          <div className="mt-5 flex flex-wrap gap-3">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setEditing(true)}
            >
              Edit
            </Button>
            <DeleteQuestionForm questionId={question.id} />
          </div>
        </>
      )}
    </li>
  );
}

function AddQuestionSection({ quizSetId }: { quizSetId: string }) {
  const [state, formAction, pending] = useActionState<
    QuizQuestionEditFormState,
    FormData
  >(createQuizQuestionAction, {});
  const [open, setOpen] = useOpenUntilSaved(state);

  if (!open) {
    return (
      <div>
        <Button type="button" variant="secondary" onClick={() => setOpen(true)}>
          Add a question
        </Button>
      </div>
    );
  }

  return (
    <form
      action={formAction}
      className="grid gap-4 rounded-[28px] border border-primary/20 bg-primary/5 p-6"
    >
      <input type="hidden" name="quizSetId" value={quizSetId} />

      <p className={fieldLabelClassName}>New question</p>

      <FormError message={state.message} />

      <QuizQuestionFields state={state} choiceCount={NEW_QUESTION_CHOICE_COUNT} />

      <div className="flex flex-wrap gap-3">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Adding..." : "Add question"}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setOpen(false)}
        >
          Cancel
        </Button>
        <p className="self-center text-xs leading-6 text-muted">
          Saved attempts keep the score they already have.
        </p>
      </div>
    </form>
  );
}

type QuizQuestionsEditorProps = {
  quizSetId: string;
  questions: EditableQuizQuestion[];
  /** True when a backup model wrote the answer key. */
  unverified: boolean;
};

export function QuizQuestionsEditor({
  quizSetId,
  questions,
  unverified,
}: QuizQuestionsEditorProps) {
  const editedCount = questions.filter((question) => question.editedAt).length;
  const allChecked = questions.length > 0 && editedCount === questions.length;

  return (
    <div className="grid gap-5">
      {unverified ? (
        <div
          className={[
            "rounded-2xl border px-4 py-3 text-sm leading-7",
            allChecked
              ? "border-success/20 bg-success/10 text-success"
              : "border-warning/40 bg-warning/10 text-warning",
          ].join(" ")}
        >
          {allChecked
            ? "You've checked every question in this quiz, so its answer key is no longer marked unverified."
            : `A backup model wrote this answer key. ${editedCount} of ${questions.length} questions checked — saving a question marks it as checked, whether or not you changed anything.`}
        </div>
      ) : null}

      {questions.length === 0 ? (
        <div className="rounded-[28px] border border-dashed border-border bg-background/70 px-6 py-10 text-center">
          <p className="text-base font-semibold text-foreground">
            This quiz has no questions
          </p>
          <p className="mx-auto mt-3 max-w-md text-sm leading-7 text-muted">
            Write one by hand, or regenerate the quiz from its source.
          </p>
        </div>
      ) : (
        <ul className="grid gap-4">
          {questions.map((question, index) => (
            <QuestionRow key={question.id} question={question} index={index} />
          ))}
        </ul>
      )}

      <AddQuestionSection quizSetId={quizSetId} />
    </div>
  );
}
