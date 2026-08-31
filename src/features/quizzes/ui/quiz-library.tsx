"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { PageIntro } from "@/src/ui/app/page-intro";
import { Segmented } from "@/src/ui/segmented";
import { StatStrip } from "@/src/ui/stat-strip";
import { QuizSetCard } from "@/src/features/quizzes/ui/quiz-set-card";
import { buttonVariants } from "@/src/ui/button";
import { PlusIcon, SearchIcon, TargetIcon } from "@/src/ui/icons";
import {
  QUIZ_SORT_OPTIONS,
  QUIZ_STATUS_LABELS,
  getQuizStatus,
  sortQuizSets,
  summarizeQuizLibrary,
  type QuizSortOption,
  type QuizStatus,
} from "@/src/features/quizzes/domain/library";
import type { SavedQuizProgress } from "@/src/features/quizzes/domain/progress";
import type { QuizSetSnapshot } from "@/src/features/quizzes/domain/types";

type StatusFilter = QuizStatus | "all";

const statusFilterOptions: Array<{ value: StatusFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "in-progress", label: QUIZ_STATUS_LABELS["in-progress"] },
  { value: "completed", label: QUIZ_STATUS_LABELS.completed },
  { value: "not-started", label: QUIZ_STATUS_LABELS["not-started"] },
];

type QuizLibraryProps = {
  quizSets: QuizSetSnapshot[];
  progressById: Record<string, SavedQuizProgress>;
  weakSpotCount: number;
  onOpenSet: (setId: string) => void;
  onOpenHistory: (setId: string) => void;
  onEditSet: (setId: string) => void;
};

export function QuizLibrary({
  quizSets,
  progressById,
  weakSpotCount,
  onOpenSet,
  onOpenHistory,
  onEditSet,
}: QuizLibraryProps) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [sort, setSort] = useState<QuizSortOption>("recent");

  const totals = useMemo(() => summarizeQuizLibrary(quizSets), [quizSets]);

  const visible = useMemo(() => {
    const query = search.trim().toLowerCase();

    const filtered = quizSets.filter((quizSet) => {
      const status = getQuizStatus(quizSet, progressById[quizSet.id]);

      if (statusFilter !== "all" && status !== statusFilter) {
        return false;
      }

      return query === "" || quizSet.title.toLowerCase().includes(query);
    });

    return sortQuizSets(filtered, sort);
  }, [quizSets, progressById, search, statusFilter, sort]);

  return (
    <div className="space-y-6">
      <PageIntro
        eyebrow="Quizzes"
        title="Practise, score, review."
        description="Every quiz stays attached to the document or collection that generated it, and each scored attempt is saved here."
        actions={
          <>
            {weakSpotCount > 0 ? (
              <Link
                href="/quizzes/weak-spots"
                className="inline-flex h-11 items-center justify-center gap-2 rounded-full border border-warning/40 bg-warning/10 px-5 text-sm font-semibold text-warning transition hover:bg-warning/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <TargetIcon className="size-4" />
                {weakSpotCount} weak {weakSpotCount === 1 ? "spot" : "spots"}
              </Link>
            ) : null}
            <Link href="/documents" className={buttonVariants()}>
              <PlusIcon className="size-4" />
              Generate a quiz
            </Link>
          </>
        }
      />

      <StatStrip
        stats={[
          { label: "Saved sets", value: totals.setCount },
          { label: "Questions", value: totals.questionCount },
          {
            label: "Average score",
            value: totals.averageScore === null ? "—" : `${totals.averageScore}%`,
          },
          { label: "Attempts saved", value: totals.attemptCount },
        ]}
      />

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex h-11 min-w-[260px] items-center gap-2.5 rounded-full border border-border bg-surface px-4 text-muted focus-within:border-primary focus-within:ring-4 focus-within:ring-ring">
            <SearchIcon className="size-4 shrink-0" />
            <span className="sr-only">Search quizzes</span>
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search quizzes"
              className="w-full border-0 bg-transparent text-sm text-foreground outline-none placeholder:text-muted/80"
            />
          </label>
          <Segmented
            label="Filter by status"
            options={statusFilterOptions}
            value={statusFilter}
            onChange={setStatusFilter}
          />
        </div>

        <div className="flex items-center gap-3">
          <span aria-live="polite" className="text-sm text-muted">
            {visible.length} {visible.length === 1 ? "quiz" : "quizzes"}
          </span>
          <label className="sr-only" htmlFor="quiz-sort">
            Sort quizzes
          </label>
          <select
            id="quiz-sort"
            value={sort}
            onChange={(event) => setSort(event.target.value as QuizSortOption)}
            className="h-11 rounded-2xl border border-border bg-surface px-3 text-sm font-semibold text-foreground outline-none focus:border-primary focus:ring-4 focus:ring-ring"
          >
            {QUIZ_SORT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {visible.length === 0 ? (
        <div className="rounded-[24px] border border-dashed border-border bg-background/70 px-6 py-10 text-center">
          <p className="text-lg font-semibold text-foreground">
            Nothing matches that
          </p>
          <p className="mx-auto mt-3 max-w-md text-sm leading-7 text-muted">
            Try a different search, or set the filter back to All.
          </p>
        </div>
      ) : (
        <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
          {visible.map((quizSet) => (
            <QuizSetCard
              key={quizSet.id}
              quizSet={quizSet}
              status={getQuizStatus(quizSet, progressById[quizSet.id])}
              progress={progressById[quizSet.id]}
              onOpen={() => onOpenSet(quizSet.id)}
              onOpenHistory={() => onOpenHistory(quizSet.id)}
              onEdit={() => onEditSet(quizSet.id)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
