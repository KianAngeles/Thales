"use client";

import { Badge } from "@/src/ui/badge";
import { ClockIcon, PencilIcon } from "@/src/ui/icons";
import { AlertTriangleIcon } from "@/src/ui/icons";
import { formatDisplayDate } from "@/src/ui/format/dates";
import { buttonVariants } from "@/src/ui/button";
import {
  QUIZ_STATUS_LABELS,
  getQuizCallToAction,
  summarizeQuizProgress,
  type QuizStatus,
} from "@/src/features/quizzes/domain/library";
import { getQuizSetSource } from "@/src/features/quizzes/domain/source";
import type { SavedQuizProgress } from "@/src/features/quizzes/domain/progress";
import type { QuizSetSnapshot } from "@/src/features/quizzes/domain/types";

const statusTone: Record<QuizStatus, "primary" | "success" | "neutral"> = {
  "in-progress": "primary",
  completed: "success",
  "not-started": "neutral",
};

const barToneClassName: Record<string, string> = {
  success: "bg-success",
  neutral: "bg-foreground/45",
  error: "bg-error",
  primary: "bg-primary",
  muted: "bg-foreground/15",
};

const valueToneClassName: Record<string, string> = {
  success: "text-success",
  neutral: "text-muted",
  error: "text-error",
  primary: "text-primary",
  muted: "text-muted",
};

const iconButtonClassName =
  "inline-flex size-10 shrink-0 items-center justify-center rounded-full border border-border bg-surface text-muted transition hover:border-primary/25 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

type QuizSetCardProps = {
  quizSet: QuizSetSnapshot;
  status: QuizStatus;
  progress: SavedQuizProgress | undefined;
  onOpen: () => void;
  onOpenHistory: () => void;
  onEdit: () => void;
};

export function QuizSetCard({
  quizSet,
  status,
  progress,
  onOpen,
  onOpenHistory,
  onEdit,
}: QuizSetCardProps) {
  const source = getQuizSetSource(quizSet);
  const summary = summarizeQuizProgress(quizSet, status, progress);
  const description =
    source?.kind === "collection"
      ? `${quizSet.questions.length} questions across ${quizSet.sourceDocumentIds.length} documents.`
      : `${quizSet.questions.length} questions saved in this quiz.`;

  return (
    <article className="lift-card flex flex-col overflow-hidden rounded-[28px] border border-border bg-surface shadow-[var(--shadow-soft)]">
      <div className="flex items-center justify-between gap-3 px-6 pt-5">
        <span className="text-xs font-semibold uppercase tracking-[0.14em] text-muted">
          {source?.kind === "collection" ? "Collection" : "Document"}
        </span>
        <Badge size="sm" tone={statusTone[status]}>
          {QUIZ_STATUS_LABELS[status]}
        </Badge>
      </div>

      <div className="flex flex-1 flex-col gap-2 px-6 pt-3">
        <h3 className="text-wrap-balance text-xl leading-tight text-foreground">
          {quizSet.title}
        </h3>
        <p className="text-sm leading-6 text-muted">{description}</p>
      </div>

      <div className="flex flex-col gap-2 px-6 pt-5">
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-xs font-semibold text-muted">{summary.label}</span>
          <span
            className={[
              "text-xs font-semibold",
              valueToneClassName[summary.tone],
            ].join(" ")}
          >
            {summary.value}
          </span>
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-foreground/8">
          <div
            className={["h-full rounded-full", barToneClassName[summary.tone]].join(" ")}
            // A set with nothing on it still shows a sliver, so the track
            // reads as a track rather than as a rendering failure.
            style={{ width: `${Math.max(summary.percent, 3)}%` }}
          />
        </div>
      </div>

      <div className="mt-5 flex flex-wrap gap-x-4 gap-y-1 border-t border-border bg-background/50 px-6 py-3 text-xs uppercase tracking-[0.1em] text-muted">
        <span>Updated {formatDisplayDate(quizSet.updatedAt)}</span>
        <span>
          {quizSet.generationCount} {quizSet.generationCount === 1 ? "run" : "runs"}
        </span>
        <span>{quizSet.model}</span>
      </div>

      {/* Kept on the card rather than only inside the quiz: this is the last
          point at which someone chooses to trust the answer key. */}
      {quizSet.degradedGrounding ? (
        <p className="flex items-start gap-2 border-t border-warning/25 bg-warning/10 px-6 py-2.5 text-xs leading-5 text-warning">
          <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" />
          Answer key written from extracted text — unverified.
        </p>
      ) : null}

      <div className="flex items-center gap-2 border-t border-border px-6 py-4">
        <button
          type="button"
          onClick={onOpen}
          className={buttonVariants({ size: "sm", className: "flex-1" })}
        >
          {getQuizCallToAction(status)}
        </button>
        {quizSet.attempts.length > 0 ? (
          <button
            type="button"
            onClick={onOpenHistory}
            title="Attempt history"
            aria-label={`Attempt history for ${quizSet.title}`}
            className={iconButtonClassName}
          >
            <ClockIcon className="size-4" />
          </button>
        ) : null}
        <button
          type="button"
          onClick={onEdit}
          title="Edit questions"
          aria-label={`Edit questions in ${quizSet.title}`}
          className={iconButtonClassName}
        >
          <PencilIcon className="size-4" />
        </button>
      </div>
    </article>
  );
}
