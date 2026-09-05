import type { SavedQuestion } from "@/src/features/research/domain/question";
import { Badge } from "@/src/ui/badge";
import { Card } from "@/src/ui/card";

// The saved question, read back.
//
// A server component: it renders text off the row and holds no state, so it
// costs the client bundle nothing and is present for a screen reader walking
// the page before any JavaScript arrives.
//
// Sections appear only when they hold something. §4 makes everything but the
// question itself skippable — qualitative work has no hypotheses and no
// variables — so an empty "Variables" heading would report a gap that is not
// one. What is genuinely missing is named once, at the bottom, as a note
// rather than as a warning.

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-2">
      <h4 className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
        {title}
      </h4>
      {children}
    </section>
  );
}

function PhraseList({ items }: { items: string[] }) {
  return (
    <ul className="space-y-1.5">
      {items.map((item) => (
        <li
          key={item}
          className="flex gap-2.5 text-sm leading-7 text-foreground"
        >
          <span aria-hidden className="mt-2.5 size-1.5 shrink-0 rounded-full bg-primary/50" />
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}

export function QuestionSummaryCard({ saved }: { saved: SavedQuestion }) {
  const { scope, variables, hypotheses } = saved;
  const hasVariables =
    variables.independent.length > 0 ||
    variables.dependent.length > 0 ||
    variables.mediating.length > 0;
  const hasHypotheses = Boolean(
    hypotheses.nullHypothesis || hypotheses.alternativeHypothesis,
  );

  // Named in the order a defence panel asks for them, so the note reads as a
  // to-do list rather than as a scolding.
  const missing = [
    saved.subQuestions.length === 0 ? "sub-questions" : null,
    scope.inScope.length === 0 && scope.delimitations.length === 0
      ? "scope"
      : null,
    hasVariables ? null : "variables",
    hasHypotheses ? null : "hypotheses",
  ].filter((entry): entry is string => Boolean(entry));

  return (
    <Card tone="quiet" className="space-y-6">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge size="sm" tone="primary">
            Research question
          </Badge>
          {saved.questionEditedAt ? (
            <Badge size="sm" tone="neutral">
              Edited by you
            </Badge>
          ) : null}
        </div>

        <p className="text-wrap-balance text-xl leading-9 text-foreground">
          {saved.researchQuestion}
        </p>
      </div>

      {saved.subQuestions.length > 0 ? (
        <Section title="Sub-questions">
          <ol className="space-y-3">
            {saved.subQuestions.map((entry, index) => (
              <li key={entry.question} className="flex gap-3">
                <span
                  aria-hidden
                  className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full border border-border bg-surface text-xs font-semibold text-muted"
                >
                  {index + 1}
                </span>
                <div className="space-y-1">
                  <p className="text-sm leading-7 text-foreground">
                    {entry.question}
                  </p>
                  {entry.rationale ? (
                    <p className="text-sm leading-6 text-muted">
                      {entry.rationale}
                    </p>
                  ) : null}
                </div>
              </li>
            ))}
          </ol>
        </Section>
      ) : null}

      {scope.inScope.length > 0 ? (
        <Section title="In scope">
          <PhraseList items={scope.inScope} />
        </Section>
      ) : null}

      {scope.delimitations.length > 0 ? (
        <Section title="Delimitations">
          <PhraseList items={scope.delimitations} />
        </Section>
      ) : null}

      {hasVariables ? (
        <Section title="Variables">
          <dl className="grid gap-3 sm:grid-cols-3">
            {(
              [
                ["Independent", variables.independent],
                ["Dependent", variables.dependent],
                ["Mediating", variables.mediating],
              ] as const
            )
              .filter(([, values]) => values.length > 0)
              .map(([label, values]) => (
                <div key={label} className="space-y-1">
                  <dt className="text-xs font-semibold text-muted">{label}</dt>
                  <dd className="text-sm leading-6 text-foreground">
                    {values.join(", ")}
                  </dd>
                </div>
              ))}
          </dl>
        </Section>
      ) : null}

      {hasHypotheses ? (
        <Section title="Hypotheses">
          <dl className="space-y-2">
            {hypotheses.nullHypothesis ? (
              <div className="flex gap-3">
                <dt className="shrink-0 text-sm font-semibold text-muted">H₀</dt>
                <dd className="text-sm leading-7 text-foreground">
                  {hypotheses.nullHypothesis}
                </dd>
              </div>
            ) : null}
            {hypotheses.alternativeHypothesis ? (
              <div className="flex gap-3">
                <dt className="shrink-0 text-sm font-semibold text-muted">H₁</dt>
                <dd className="text-sm leading-7 text-foreground">
                  {hypotheses.alternativeHypothesis}
                </dd>
              </div>
            ) : null}
          </dl>
        </Section>
      ) : null}

      {missing.length > 0 ? (
        <p className="border-t border-border/60 pt-4 text-sm leading-6 text-muted">
          {`Still open: ${missing.join(", ")}. None of it blocks the next phase — fill it in when the shape of the study settles.`}
        </p>
      ) : null}
    </Card>
  );
}
