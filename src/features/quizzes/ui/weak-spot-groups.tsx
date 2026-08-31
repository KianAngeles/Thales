"use client";

import { useState } from "react";
import Link from "next/link";
import { WeakSpotDrill } from "@/src/features/quizzes/ui/weak-spot-drill";
import { Card, CardTitle } from "@/src/ui/card";
import type { WeakSpotGroup, WeakSpotState } from "@/src/features/quizzes/server/weak-spots";

const stateLabels: Record<WeakSpotState, string> = {
  repeat: "Keeps coming back",
  slipped: "Slipped",
  new: "Missed",
};

const stateClassNames: Record<WeakSpotState, string> = {
  repeat: "border-error/20 bg-error/10 text-error",
  slipped: "border-warning/30 bg-warning/10 text-warning",
  new: "border-border bg-surface text-muted",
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

  return (
    <div className="grid gap-5">
      {groups.map((group) => (
        <Card key={group.quizSetId}>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
                {group.source?.kind === "collection" ? "Collection" : "Document"}
              </p>
              <CardTitle className="mt-2 text-xl">
                {group.source?.label ?? "Saved quiz"}
              </CardTitle>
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

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {group.degradedGrounding ? (
                // The answer key here was not written by Gemini, so a "weak
                // spot" may be the key being wrong rather than the student.
                <span
                  className="rounded-full border border-warning/30 bg-warning/10 px-3 py-1 text-xs font-semibold uppercase tracking-[0.16em] text-warning"
                  title="This quiz's answer key was written by a backup model and is unverified."
                >
                  Unverified key
                </span>
              ) : null}
              {group.questions.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setDrillingSetId(group.quizSetId)}
                  className="inline-flex h-10 items-center justify-center rounded-full border border-primary bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-strong"
                >
                  Practise these {group.questions.length}
                </button>
              ) : null}
              <Link
                href={`/quizzes?set=${group.quizSetId}`}
                className="inline-flex h-10 items-center justify-center rounded-full border border-border bg-surface px-4 text-sm font-semibold text-foreground hover:bg-surface-strong"
              >
                Retake quiz
              </Link>
            </div>
          </div>

          {group.questions.length > 0 ? (
            <ul className="mt-5 grid gap-3">
              {group.questions.map((question) => (
                <li
                  key={question.id}
                  className="rounded-[20px] border border-border bg-background/70 px-5 py-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <p className="min-w-0 flex-1 text-sm leading-7 text-foreground">
                      {question.prompt}
                    </p>
                    <span
                      className={[
                        "shrink-0 rounded-full border px-3 py-1 text-xs font-semibold uppercase tracking-[0.16em]",
                        stateClassNames[question.state],
                      ].join(" ")}
                    >
                      {stateLabels[question.state]}
                    </span>
                  </div>
                  <p className="mt-2 text-xs uppercase tracking-[0.14em] text-muted">
                    Missed {question.timesMissed} of {question.timesAsked}{" "}
                    {question.timesAsked === 1 ? "attempt" : "attempts"}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-5 rounded-[20px] border border-success/15 bg-success/10 px-5 py-4 text-sm leading-7 text-success">
              All clear — you got every question right on your most recent
              attempt.
            </p>
          )}
        </Card>
      ))}
    </div>
  );
}
