"use client";

import { useState } from "react";
import Link from "next/link";
import { WeakSpotDrill } from "@/src/features/quizzes/ui/weak-spot-drill";
import { Badge } from "@/src/ui/badge";
import { Button, buttonVariants } from "@/src/ui/button";
import { StatStrip } from "@/src/ui/stat-strip";
import { CheckIcon } from "@/src/ui/icons";
import type { WeakSpotGroup, WeakSpotState } from "@/src/features/quizzes/domain/types";

const stateLabels: Record<WeakSpotState, string> = {
  repeat: "Keeps coming back",
  slipped: "Slipped",
  new: "Missed",
};

const stateTones: Record<WeakSpotState, "error" | "warning" | "neutral"> = {
  repeat: "error",
  slipped: "warning",
  new: "neutral",
};

const stateBarClassNames: Record<WeakSpotState, string> = {
  repeat: "bg-error",
  slipped: "bg-warning",
  new: "bg-muted",
};

export function WeakSpotGroups({ groups }: { groups: WeakSpotGroup[] }) {
  // Drilling is scoped to one source at a time on purpose: a run spanning
  // several quizzes leaves no single quiz to retake afterwards, so the loop
  // never closes.
  const [drillingSetId, setDrillingSetId] = useState<string | null>(null);

  const drilling = groups.find((group) => group.quizSetId === drillingSetId);

  if (drilling) {
    return (
      <WeakSpotDrill
        sourceLabel={drilling.source?.label ?? "this quiz"}
        questions={drilling.questions}
        retakeHref={`/quizzes?set=${drilling.quizSetId}`}
        onExit={() => setDrillingSetId(null)}
      />
    );
  }

  const allQuestions = groups.flatMap((group) => group.questions);
  const clearedCount = groups.reduce(
    (total, group) => total + group.clearedCount,
    0,
  );

  return (
    <div className="grid gap-5">
      <StatStrip
        stats={[
          {
            label: "Keeps coming back",
            tone: "error",
            value: allQuestions.filter((question) => question.state === "repeat")
              .length,
          },
          {
            label: "Slipped",
            tone: "warning",
            value: allQuestions.filter((question) => question.state === "slipped")
              .length,
          },
          { label: "Cleared", value: clearedCount },
        ]}
      />

      {groups.map((group) => (
        <section
          key={group.quizSetId}
          className="overflow-hidden rounded-[28px] border border-border bg-surface shadow-[var(--shadow-soft)]"
        >
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border px-6 py-5">
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">
                {group.source?.kind === "collection" ? "Collection" : "Document"}
              </p>
              <h2 className="mt-2 text-xl text-foreground">
                {group.source?.label ?? "Saved quiz"}
              </h2>
              <p className="mt-2 text-sm leading-7 text-muted">
                {group.questions.length}{" "}
                {group.questions.length === 1 ? "question" : "questions"} missed on
                your most recent attempt
                {group.clearedCount > 0
                  ? ` · ${group.clearedCount} cleared since earlier attempts`
                  : ""}
                .
              </p>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2.5">
              {group.degradedGrounding ? (
                // The answer key here was not written by Gemini, so a "weak
                // spot" may be the key being wrong rather than the student.
                <Badge
                  size="sm"
                  tone="warning"
                  title="This quiz's answer key was written by a backup model and is unverified."
                >
                  Unverified key
                </Badge>
              ) : null}
              {group.questions.length > 0 ? (
                <Button
                  size="sm"
                  onClick={() => setDrillingSetId(group.quizSetId)}
                >
                  Practise these {group.questions.length}
                </Button>
              ) : null}
              <Link
                href={`/quizzes?set=${group.quizSetId}`}
                className={buttonVariants({ variant: "secondary", size: "sm" })}
              >
                Retake quiz
              </Link>
            </div>
          </div>

          {group.questions.length > 0 ? (
            <ul>
              {group.questions.map((question) => {
                const missRate = Math.round(
                  (question.timesMissed / question.timesAsked) * 100,
                );

                return (
                  <li
                    key={question.id}
                    className="flex flex-wrap items-start gap-4 border-b border-border px-6 py-4 last:border-b-0"
                  >
                    <Badge
                      size="sm"
                      tone={stateTones[question.state]}
                      className="min-w-[132px] justify-center"
                    >
                      {stateLabels[question.state]}
                    </Badge>
                    <div className="min-w-[16rem] flex-1">
                      <p className="text-sm leading-6 text-foreground">
                        {question.prompt}
                      </p>
                      <p className="mt-1.5 text-xs uppercase tracking-[0.12em] text-muted">
                        Missed {question.timesMissed} of {question.timesAsked}{" "}
                        {question.timesAsked === 1 ? "attempt" : "attempts"}
                      </p>
                    </div>
                    {/* How reliably this one goes wrong, which is what decides
                        whether it is worth drilling before the others. */}
                    <div className="w-24 shrink-0">
                      <div className="h-1.5 overflow-hidden rounded-full bg-foreground/8">
                        <div
                          className={[
                            "h-full rounded-full",
                            stateBarClassNames[question.state],
                          ].join(" ")}
                          style={{ width: `${missRate}%` }}
                        />
                      </div>
                      <p className="mt-1.5 text-right text-xs text-muted">
                        {missRate}% missed
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="flex items-center gap-4 bg-success/10 px-6 py-5">
              <span
                aria-hidden
                className="flex size-9 shrink-0 items-center justify-center rounded-full bg-success/20 text-success"
              >
                <CheckIcon className="size-5" />
              </span>
              <div>
                <p className="text-sm font-semibold text-foreground">
                  {group.source?.label ?? "This quiz"} — all clear
                </p>
                <p className="mt-1 text-sm leading-6 text-muted">
                  You got every question right on your most recent attempt.
                  {group.clearedCount > 0
                    ? ` ${group.clearedCount} cleared since earlier attempts.`
                    : ""}
                </p>
              </div>
            </div>
          )}
        </section>
      ))}
    </div>
  );
}
