"use client";

import { useState } from "react";
import type { SaveQuestionFormState } from "@/src/features/research/actions/question";
import {
  MAX_RESEARCH_LIST_ITEMS,
  MAX_SUB_QUESTIONS,
  RESEARCH_QUESTION_MAX_LENGTH,
} from "@/src/features/research/domain/limits";
import type {
  ProjectHypotheses,
  ProjectScope,
  ProjectVariables,
  SubQuestion,
} from "@/src/features/research/domain/project-fields";
import type { SavedQuestion } from "@/src/features/research/domain/question";
import { Button } from "@/src/ui/button";
import { Input } from "@/src/ui/input";
import { Textarea } from "@/src/ui/textarea";

// Everything the Question phase saves, in one form.
//
// Only the question at the top is required. §4 makes the rest skippable for a
// reason that is not politeness: qualitative work has no variables and no
// hypotheses, and a form that demanded them would teach a student to invent
// some. The tab says what is still open afterwards instead.
//
// The list fields are held in React state and submitted as one JSON field
// each, rather than as dozens of indexed inputs. The action parses them with
// the same zod schema either way and treats unreadable JSON as absent, so a
// broken hidden field costs the optional lists, never the question itself.

type QuestionEditorProps = {
  projectId: string;
  /** The saved question, when there is one. */
  saved: SavedQuestion | null;
  /**
   * A coach candidate the student picked, which seeds the question box.
   * Present means this save is a `coach` one until they change the text.
   */
  candidate?: string;
  onCancel: () => void;
  /**
   * The save action, owned by the panel above.
   *
   * `useOpenUntilSaved` closes this form on the action state identity, and
   * the state has to outlive the form for that to work — a form that held its
   * own would unmount with the result still in it.
   */
  state: SaveQuestionFormState;
  formAction: (payload: FormData) => void;
  pending: boolean;
};

const emptySubQuestion: SubQuestion = { question: "", rationale: "" };

function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <span className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
      {children}
    </span>
  );
}

/**
 * A short list of phrases — scope entries, delimitations, variables.
 *
 * One row per entry with its own remove control, rather than a comma-separated
 * box. A student writing "teachers in Region IV-A, public secondary only" in a
 * single field means two delimitations and gets one, and nothing downstream
 * can tell the difference.
 */
function PhraseListField({
  label,
  hint,
  values,
  onChange,
}: {
  label: string;
  hint?: string;
  values: string[];
  onChange: (next: string[]) => void;
}) {
  return (
    <div className="space-y-2">
      <FieldLabel>{label}</FieldLabel>
      {hint ? <p className="text-xs leading-5 text-muted">{hint}</p> : null}

      <div className="space-y-2">
        {values.map((value, index) => (
          <div key={index} className="flex gap-2">
            <Input
              value={value}
              aria-label={`${label} ${index + 1}`}
              onChange={(event) =>
                onChange(
                  values.map((entry, position) =>
                    position === index ? event.target.value : entry,
                  ),
                )
              }
            />
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() =>
                onChange(values.filter((_, position) => position !== index))
              }
            >
              Remove
            </Button>
          </div>
        ))}
      </div>

      {values.length < MAX_RESEARCH_LIST_ITEMS ? (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => onChange([...values, ""])}
        >
          {values.length === 0 ? `Add ${label.toLowerCase()}` : "Add another"}
        </Button>
      ) : null}
    </div>
  );
}

export function QuestionEditor({
  projectId,
  saved,
  candidate,
  onCancel,
  state,
  formAction,
  pending,
}: QuestionEditorProps) {
  const [question, setQuestion] = useState(
    candidate ?? saved?.researchQuestion ?? "",
  );
  const [subQuestions, setSubQuestions] = useState<SubQuestion[]>(
    saved?.subQuestions ?? [],
  );
  const [scope, setScope] = useState<ProjectScope>(
    saved?.scope ?? { inScope: [], delimitations: [] },
  );
  const [variables, setVariables] = useState<ProjectVariables>(
    saved?.variables ?? { independent: [], dependent: [], mediating: [] },
  );
  const [hypotheses, setHypotheses] = useState<ProjectHypotheses>(
    saved?.hypotheses ?? { nullHypothesis: "", alternativeHypothesis: "" },
  );

  // A candidate accepted with its text untouched is not a hand edit, which is
  // the whole `Summary.editedAt` contract this mirrors. The moment the student
  // changes a character it becomes one, and the stamp starts meaning
  // something again.
  const source =
    candidate !== undefined && question === candidate ? "coach" : "manual";

  return (
    <form action={formAction} className="space-y-7">
      <input type="hidden" name="projectId" value={projectId} />
      <input type="hidden" name="source" value={source} />
      <input
        type="hidden"
        name="subQuestions"
        value={JSON.stringify(subQuestions)}
      />
      <input type="hidden" name="scope" value={JSON.stringify(scope)} />
      <input type="hidden" name="variables" value={JSON.stringify(variables)} />
      <input
        type="hidden"
        name="hypotheses"
        value={JSON.stringify(hypotheses)}
      />

      {state.message ? (
        <div className="rounded-2xl border border-error/15 bg-error/10 px-4 py-3 text-sm text-error">
          {state.message}
        </div>
      ) : null}

      <label className="block space-y-2">
        <FieldLabel>Research question</FieldLabel>
        <Textarea
          name="researchQuestion"
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          rows={3}
          maxLength={RESEARCH_QUESTION_MAX_LENGTH}
          required
          className="min-h-[104px]"
          placeholder="One question, narrow enough that you could describe how you would answer it."
        />
        {state.fieldErrors?.researchQuestion ? (
          <span className="text-sm text-error">
            {state.fieldErrors.researchQuestion}
          </span>
        ) : null}
      </label>

      <div className="space-y-3">
        <FieldLabel>Sub-questions</FieldLabel>
        <p className="text-xs leading-5 text-muted">
          Two to {MAX_SUB_QUESTIONS} is usual — each one a piece of the main
          question you could answer on its own. Skip them for now if the shape
          is not settled.
        </p>

        {subQuestions.map((entry, index) => (
          <div
            key={index}
            className="space-y-2 rounded-2xl border border-border bg-surface/70 p-[18px]"
          >
            <Input
              value={entry.question}
              aria-label={`Sub-question ${index + 1}`}
              placeholder={`Sub-question ${index + 1}`}
              onChange={(event) =>
                setSubQuestions(
                  subQuestions.map((item, position) =>
                    position === index
                      ? { ...item, question: event.target.value }
                      : item,
                  ),
                )
              }
            />
            <Input
              value={entry.rationale}
              aria-label={`Why sub-question ${index + 1} matters`}
              placeholder="Why this one matters to the main question"
              onChange={(event) =>
                setSubQuestions(
                  subQuestions.map((item, position) =>
                    position === index
                      ? { ...item, rationale: event.target.value }
                      : item,
                  ),
                )
              }
            />
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() =>
                setSubQuestions(
                  subQuestions.filter((_, position) => position !== index),
                )
              }
            >
              Remove
            </Button>
          </div>
        ))}

        {subQuestions.length < MAX_SUB_QUESTIONS ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() =>
              setSubQuestions([...subQuestions, { ...emptySubQuestion }])
            }
          >
            {subQuestions.length === 0 ? "Add a sub-question" : "Add another"}
          </Button>
        ) : null}
      </div>

      <div className="grid gap-6 sm:grid-cols-2">
        <PhraseListField
          label="In scope"
          hint="Who and what the study actually covers."
          values={scope.inScope}
          onChange={(inScope) => setScope({ ...scope, inScope })}
        />
        <PhraseListField
          label="Delimitations"
          hint="What you are deliberately leaving out, and will be asked about."
          values={scope.delimitations}
          onChange={(delimitations) => setScope({ ...scope, delimitations })}
        />
      </div>

      <div className="grid gap-6 sm:grid-cols-3">
        <PhraseListField
          label="Independent"
          values={variables.independent}
          onChange={(independent) =>
            setVariables({ ...variables, independent })
          }
        />
        <PhraseListField
          label="Dependent"
          values={variables.dependent}
          onChange={(dependent) => setVariables({ ...variables, dependent })}
        />
        <PhraseListField
          label="Mediating"
          values={variables.mediating}
          onChange={(mediating) => setVariables({ ...variables, mediating })}
        />
      </div>

      <div className="space-y-3">
        <FieldLabel>Hypotheses</FieldLabel>
        <p className="text-xs leading-5 text-muted">
          For quantitative work. Leave both empty otherwise.
        </p>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium text-muted">
            Null hypothesis (H₀)
          </span>
          <Input
            value={hypotheses.nullHypothesis}
            onChange={(event) =>
              setHypotheses({
                ...hypotheses,
                nullHypothesis: event.target.value,
              })
            }
          />
        </label>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium text-muted">
            Alternative hypothesis (H₁)
          </span>
          <Input
            value={hypotheses.alternativeHypothesis}
            onChange={(event) =>
              setHypotheses({
                ...hypotheses,
                alternativeHypothesis: event.target.value,
              })
            }
          />
        </label>
      </div>

      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={pending || question.trim().length === 0}>
          {pending ? "Saving..." : "Save question"}
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={onCancel}
          disabled={pending}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}
