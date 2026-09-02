"use client";

import { useActionState, useId, useState } from "react";
import {
  CitationStyle,
  ResearchLevel,
  ResearchPaperType,
  ResearchTemplate,
} from "@prisma/client";
import {
  createResearchProjectAction,
  type ResearchProjectFormState,
} from "@/src/features/research/actions/projects";
import { RESEARCH_TITLE_MAX_LENGTH } from "@/src/features/research/domain/limits";
import { getTemplateSlots } from "@/src/features/research/domain/templates";
import { Button } from "@/src/ui/button";
import { Dialog } from "@/src/ui/dialog";
import { Input } from "@/src/ui/input";

// Five decisions, and only the first is required. Paper type, level, template
// and citation style all carry the same default the column does, so a student
// who wants to start writing can type a title and press the button.
//
// The template preview is the one piece of feedback worth the space: picking
// "five-chapter" over "IMRaD" changes the shape of the paper, and naming the
// sections is the difference between an informed choice and a guess.

const paperTypeLabels: Record<ResearchPaperType, string> = {
  [ResearchPaperType.THESIS]: "Thesis",
  [ResearchPaperType.CAPSTONE]: "Capstone",
  [ResearchPaperType.TERM_PAPER]: "Term paper",
  [ResearchPaperType.RESEARCH_PROPOSAL]: "Research proposal",
};

const levelLabels: Record<ResearchLevel, string> = {
  [ResearchLevel.SENIOR_HIGH]: "Senior high",
  [ResearchLevel.UNDERGRADUATE]: "Undergraduate",
  [ResearchLevel.GRADUATE]: "Graduate",
};

const templateLabels: Record<ResearchTemplate, string> = {
  [ResearchTemplate.IMRAD]: "IMRaD",
  [ResearchTemplate.FIVE_CHAPTER]: "Five chapter",
  [ResearchTemplate.PROPOSAL]: "Proposal (Ch. 1–3)",
};

const citationStyleLabels: Record<CitationStyle, string> = {
  [CitationStyle.APA7]: "APA 7",
  [CitationStyle.MLA9]: "MLA 9",
  [CitationStyle.IEEE]: "IEEE",
  [CitationStyle.CHICAGO]: "Chicago",
};

const selectClassName =
  "h-12 w-full appearance-none rounded-2xl border border-border bg-surface px-4 text-sm text-foreground outline-none focus:border-primary focus:ring-4 focus:ring-ring";

const fieldLabelClassName =
  "mb-1.5 block text-sm font-semibold text-foreground";

function Field({
  label,
  htmlFor,
  hint,
  children,
}: {
  label: string;
  htmlFor: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label htmlFor={htmlFor} className={fieldLabelClassName}>
        {label}
      </label>
      {children}
      {hint ? <p className="mt-1.5 text-xs text-muted">{hint}</p> : null}
    </div>
  );
}

const initialState: ResearchProjectFormState = {};

export function CreateProjectDialog({
  open,
  onClose,
  defaultCitationStyle,
}: {
  open: boolean;
  onClose: () => void;
  /** Seeded from `UserPreference.researchCitationStyle`. */
  defaultCitationStyle: CitationStyle;
}) {
  // Mounted only while open, by the library. That is what resets the template
  // preview and any failed attempt's errors between openings — an effect
  // clearing them on close would be the same reset, done later and wrongly.
  const ids = {
    title: useId(),
    field: useId(),
    paperType: useId(),
    level: useId(),
    template: useId(),
    citationStyle: useId(),
  };
  const [state, formAction, pending] = useActionState(
    createResearchProjectAction,
    initialState,
  );
  const [template, setTemplate] = useState<ResearchTemplate>(
    ResearchTemplate.IMRAD,
  );

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Start a research project"
      description="Only the title is required. Everything else can change later — none of it locks the paper into a shape."
      size="lg"
    >
      <form action={formAction} className="space-y-5">
        <Field
          label="Working title"
          htmlFor={ids.title}
          hint="A full thesis title fits. You can sharpen it once the question is settled."
        >
          <Input
            id={ids.title}
            name="title"
            required
            maxLength={RESEARCH_TITLE_MAX_LENGTH}
            autoComplete="off"
            placeholder="Teacher workload and burnout in senior high schools"
            aria-describedby={
              state.fieldErrors?.title ? `${ids.title}-error` : undefined
            }
            aria-invalid={state.fieldErrors?.title ? true : undefined}
          />
          {state.fieldErrors?.title ? (
            <p id={`${ids.title}-error`} className="mt-1.5 text-sm text-error">
              {state.fieldErrors.title}
            </p>
          ) : null}
        </Field>

        <Field
          label="Field of study"
          htmlFor={ids.field}
          hint="Optional. Sets the register later phases write in."
        >
          <Input
            id={ids.field}
            name="field"
            autoComplete="off"
            placeholder="Education"
            aria-invalid={state.fieldErrors?.field ? true : undefined}
          />
          {state.fieldErrors?.field ? (
            <p className="mt-1.5 text-sm text-error">
              {state.fieldErrors.field}
            </p>
          ) : null}
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Paper type" htmlFor={ids.paperType}>
            <select
              id={ids.paperType}
              name="paperType"
              defaultValue={ResearchPaperType.THESIS}
              className={selectClassName}
            >
              {Object.values(ResearchPaperType).map((value) => (
                <option key={value} value={value}>
                  {paperTypeLabels[value]}
                </option>
              ))}
            </select>
          </Field>

          <Field label="Level" htmlFor={ids.level}>
            <select
              id={ids.level}
              name="level"
              defaultValue={ResearchLevel.UNDERGRADUATE}
              className={selectClassName}
            >
              {Object.values(ResearchLevel).map((value) => (
                <option key={value} value={value}>
                  {levelLabels[value]}
                </option>
              ))}
            </select>
          </Field>

          <Field label="Paper shape" htmlFor={ids.template}>
            <select
              id={ids.template}
              name="template"
              value={template}
              onChange={(event) =>
                setTemplate(event.target.value as ResearchTemplate)
              }
              className={selectClassName}
            >
              {Object.values(ResearchTemplate).map((value) => (
                <option key={value} value={value}>
                  {templateLabels[value]}
                </option>
              ))}
            </select>
          </Field>

          <Field
            label="Citation style"
            htmlFor={ids.citationStyle}
            hint="From your settings."
          >
            <select
              id={ids.citationStyle}
              name="citationStyle"
              defaultValue={defaultCitationStyle}
              className={selectClassName}
            >
              {Object.values(CitationStyle).map((value) => (
                <option key={value} value={value}>
                  {citationStyleLabels[value]}
                </option>
              ))}
            </select>
          </Field>
        </div>

        {/* What the chosen shape actually commits to. Sections are created in
            a later phase; this is the preview, not the outline. */}
        <div className="rounded-2xl border border-border bg-background/60 px-4 py-3">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted">
            Sections in this shape
          </p>
          <ol className="mt-2 flex flex-wrap gap-x-2 gap-y-1 text-sm text-foreground">
            {getTemplateSlots(template).map((slot, index) => (
              <li key={slot.slot} className="flex items-center gap-2">
                {index > 0 ? (
                  <span aria-hidden className="text-muted/60">
                    ·
                  </span>
                ) : null}
                {slot.title}
              </li>
            ))}
          </ol>
        </div>

        {state.message ? (
          <p role="status" className="text-sm text-error">
            {state.message}
          </p>
        ) : null}

        <div className="flex flex-wrap gap-3 pt-1">
          <Button type="submit" disabled={pending}>
            {pending ? "Creating…" : "Create project"}
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={pending}
            onClick={onClose}
          >
            Cancel
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
