import type { ReactNode } from "react";
import type { DocumentView } from "@/src/features/documents/domain/document-view";
import { ViewLink } from "@/src/features/documents/ui/detail/view-link";
import { Card } from "@/src/ui/card";
import { CheckIcon } from "@/src/ui/icons";

// Overview's three-up: what exists, what does not, and one way into each.
//
// Every generate button on this page lives on its own tab next to the
// provenance and the empty-state copy that explain it. These cards send you
// there rather than carrying a fourth and fifth copy of the same form.

type StudyMaterialCardProps = {
  title: string;
  view: DocumentView;
  /** Present when the artifact has been generated. */
  body: ReactNode;
  openLabel: string;
  /** Shown instead when it has not. */
  emptyBody: string;
  emptyLabel: string;
  generated: boolean;
};

function StudyMaterialCard({
  title,
  view,
  body,
  openLabel,
  emptyBody,
  emptyLabel,
  generated,
}: StudyMaterialCardProps) {
  return (
    <Card tone="quiet" className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[15px] font-semibold text-foreground">{title}</p>
        {generated ? (
          <CheckIcon className="size-4 text-success" aria-label="Generated" />
        ) : null}
      </div>

      {generated ? body : (
        <p className="text-[13px] leading-6 text-muted">{emptyBody}</p>
      )}

      <ViewLink view={view} className="mt-auto self-start text-[13px]">
        {generated ? openLabel : emptyLabel}
      </ViewLink>
    </Card>
  );
}

export type StudyMaterialsProps = {
  progressLabel: string;
  summary: { generated: boolean; excerpt: string | null };
  flashcards: { generated: boolean; cardCount: number; updatedLabel: string | null };
  quiz: {
    generated: boolean;
    questionCount: number;
    scoreLabel: string | null;
    attemptLabel: string | null;
  };
};

export function StudyMaterialCards({
  progressLabel,
  summary,
  flashcards,
  quiz,
}: StudyMaterialsProps) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="text-xl text-foreground">Study materials</h2>
        <p className="text-[13px] text-muted">{progressLabel}</p>
      </div>

      <div className="mt-4 grid gap-4 md:grid-cols-3">
        <StudyMaterialCard
          title="Summary"
          view="summary"
          generated={summary.generated}
          body={
            <p className="line-clamp-4 text-[13px] leading-6 text-muted">
              {summary.excerpt}
            </p>
          }
          openLabel="Open summary →"
          emptyBody="Not generated yet. Thales can turn this document into a focused study summary."
          emptyLabel="Generate summary →"
        />

        <StudyMaterialCard
          title="Flashcards"
          view="flashcards"
          generated={flashcards.generated}
          body={
            <div className="grid gap-1 text-[13px] leading-[22px] text-muted">
              <p>
                <span className="font-semibold text-foreground">
                  {flashcards.cardCount}
                </span>{" "}
                cards
              </p>
              {flashcards.updatedLabel ? <p>{flashcards.updatedLabel}</p> : null}
            </div>
          }
          openLabel="Review cards →"
          emptyBody="No deck yet. Prompt-and-answer cards drawn from this source."
          emptyLabel="Generate flashcards →"
        />

        <StudyMaterialCard
          title="Quiz"
          view="quiz"
          generated={quiz.generated}
          body={
            <div className="grid gap-1 text-[13px] leading-[22px] text-muted">
              <p>
                <span className="font-semibold text-foreground">
                  {quiz.questionCount}
                </span>{" "}
                questions
              </p>
              {quiz.scoreLabel ? <p>{quiz.scoreLabel}</p> : null}
              {quiz.attemptLabel ? <p>{quiz.attemptLabel}</p> : null}
            </div>
          }
          openLabel="Take quiz →"
          emptyBody="No quiz yet. A scored multiple-choice self-test on this material."
          emptyLabel="Generate quiz →"
        />
      </div>
    </div>
  );
}
