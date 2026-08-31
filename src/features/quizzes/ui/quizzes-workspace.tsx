"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { QuizTakingSurface } from "@/src/features/quizzes/ui/quiz-taking-surface";
import { Card, CardDescription, CardTitle } from "@/src/ui/card";
import type { QuizDefaults } from "@/src/features/settings/domain/defaults";
import { getQuizSetSource } from "@/src/features/quizzes/domain/source";
import type { QuizSetSnapshot } from "@/src/features/quizzes/server/quizzes";

const dateFormatter = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
});

function formatDisplayDate(value: Date | string) {
  return dateFormatter.format(typeof value === "string" ? new Date(value) : value);
}

function getScorePercentage(correctAnswers: number, totalQuestions: number) {
  if (totalQuestions === 0) {
    return 0;
  }

  return Math.round((correctAnswers / totalQuestions) * 100);
}

type QuizzesWorkspaceProps = {
  quizSets: QuizSetSnapshot[];
  /** Passed straight through to the chooser; nothing here reads it. */
  quizDefaults: QuizDefaults;
};

export function QuizzesWorkspace({
  quizSets,
  quizDefaults,
}: QuizzesWorkspaceProps) {
  const searchParams = useSearchParams();
  const requestedSetId = searchParams.get("set")?.trim() || null;
  const requestedAttemptId = searchParams.get("attempt")?.trim() || null;
  const setMap = useMemo(
    () => new Map(quizSets.map((set) => [set.id, set])),
    [quizSets],
  );
  const activeSet =
    (requestedSetId ? setMap.get(requestedSetId) : null) ?? quizSets[0] ?? null;
  const activeSource = activeSet ? getQuizSetSource(activeSet) : null;

  function openSet(setId: string) {
    if (activeSet?.id === setId) {
      return;
    }

    window.history.pushState(null, "", `/quizzes?set=${setId}`);
  }

  return (
    <section className="grid gap-6 xl:grid-cols-[0.82fr_1.18fr]">
      <Card className="h-fit">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
          Saved sets
        </p>
        <CardTitle className="mt-3 text-2xl">Review by source</CardTitle>
        <CardDescription className="mt-3 text-base">
          Each quiz stays attached to what generated it — a single document, or
          a whole collection.
        </CardDescription>

        <div className="mt-6 grid gap-3">
          {quizSets.map((set) => {
            const active = activeSet?.id === set.id;
            const latestAttempt = set.attempts[0];
            const source = getQuizSetSource(set);

            return (
              <button
                key={set.id}
                type="button"
                onClick={() => openSet(set.id)}
                className={[
                  "rounded-[24px] border px-5 py-5 text-left",
                  active
                    ? "border-primary/25 bg-primary/10"
                    : "border-border bg-background/70 hover:border-primary/20 hover:bg-surface-strong/70",
                ].join(" ")}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-lg font-semibold text-foreground">
                      {source?.label ?? set.title}
                    </p>
                    <p className="mt-2 text-sm leading-7 text-muted">
                      {source?.kind === "collection"
                        ? `${set.questions.length} questions across ${set.sourceDocumentIds.length} documents.`
                        : `${set.questions.length} questions saved in this quiz.`}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-2">
                    {source?.kind === "collection" ? (
                      <span className="rounded-full border border-primary/25 bg-primary/10 px-3 py-1 text-xs font-semibold uppercase tracking-[0.16em] text-primary">
                        Collection
                      </span>
                    ) : null}
                    <span className="rounded-full border border-border bg-surface px-3 py-1 text-xs font-semibold uppercase tracking-[0.16em] text-muted">
                      {set.generationCount} runs
                    </span>
                  </div>
                </div>

                {latestAttempt ? (
                  <div className="mt-4 rounded-[20px] border border-success/15 bg-success/10 px-4 py-3 text-sm text-success">
                    Latest score:{" "}
                    {getScorePercentage(
                      latestAttempt.correctAnswers,
                      latestAttempt.totalQuestions,
                    )}
                    % ({latestAttempt.correctAnswers}/
                    {latestAttempt.totalQuestions})
                  </div>
                ) : null}

                <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-xs uppercase tracking-[0.14em] text-muted">
                  <span>Updated {formatDisplayDate(set.updatedAt)}</span>
                  <span>Model {set.model}</span>
                </div>
              </button>
            );
          })}
        </div>
      </Card>

      {activeSet ? (
        <Card>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
            Quiz surface
          </p>
          <CardTitle className="mt-3 text-2xl">{activeSet.title}</CardTitle>
          <CardDescription className="mt-3 text-base">
            {activeSource ? (
              <>
                {activeSource.kind === "collection"
                  ? "Self-test flow across the "
                  : "Self-test flow for "}
                <Link href={activeSource.href} className="font-semibold text-primary">
                  {activeSource.label}
                </Link>
                {activeSource.kind === "collection" ? " collection." : "."}
              </>
            ) : (
              "Self-test flow."
            )}
          </CardDescription>

          <div className="mt-6">
            <QuizTakingSurface
              key={`${activeSet.id}:${requestedAttemptId ?? "fresh"}`}
              quizSet={activeSet}
              source={activeSource}
              quizDefaults={quizDefaults}
              activeAttemptId={requestedAttemptId ?? undefined}
            />
          </div>
        </Card>
      ) : null}
    </section>
  );
}
