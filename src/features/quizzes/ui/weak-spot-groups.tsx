"use client";

import { useState } from "react";
import Link from "next/link";
import { WeakSpotDrill } from "@/src/features/quizzes/ui/weak-spot-drill";
import { Badge } from "@/src/ui/badge";
import { Button, buttonVariants } from "@/src/ui/button";
import { StatStrip } from "@/src/ui/stat-strip";
import type { WeakSpotGroup, WeakSpotState } from "@/src/features/quizzes/domain/types";

const stateLabels: Record<WeakSpotState, string> = {
  repeat: "Keeps coming back",
  slipped: "Slipped",
  new: "Missed",
};

/**
 * The questions missed on the latest try at each quiz, one panel per quiz.
 *
 * Monochrome like the rest of Study: a question that keeps coming back is
 * marked by its words and a fuller miss bar, not by a colour. Amber is left
 * for the one real warning here, an answer key nobody has verified.
 */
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
        retakeHref={`/quizzes?set=${encodeURIComponent(drilling.quizSetId)}&start=1`}
        onExit={() => setDrillingSetId(null)}
      />
    );
  }

  const allQuestions = groups.flatMap((group) => group.questions);
  const clearedCount = groups.reduce((total, group) => total + group.clearedCount, 0);
  // One primary action on the page: practising the quiz with the most to
  // practise. The rest are the same action, a step quieter.
  const firstWithQuestions = groups.find((group) => group.questions.length > 0)?.quizSetId;

  return (
    <div className="flex flex-col gap-4">
      <StatStrip
        stats={[
          { label: "Keeps coming back", value: allQuestions.filter((question) => question.state === "repeat").length },
          { label: "Slipped", value: allQuestions.filter((question) => question.state === "slipped").length },
          { label: "Cleared since earlier tries", value: clearedCount },
        ]}
      />

      {groups.map((group) => {
        const title = group.source?.label ?? "Saved quiz";
        const headingId = `weak-${group.quizSetId}`;

        return (
          <section key={group.quizSetId} aria-labelledby={headingId} className="overflow-hidden rounded-panel border border-border">
            <div className="flex flex-col gap-3 bg-surface px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 flex-col gap-0.5">
                <h2 id={headingId} className="truncate font-medium text-foreground">
                  {title}
                </h2>
                <p className="text-meta text-faint">
                  {group.source?.kind === "collection" ? "Collection quiz" : "Document quiz"} ·{" "}
                  {group.questions.length > 0
                    ? `${group.questions.length} missed on your latest try`
                    : "Every question right on your latest try"}
                  {group.clearedCount > 0 ? ` · ${group.clearedCount} cleared` : ""}
                </p>
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-2">
                {group.degradedGrounding ? (
                  // The answer key here was not written by Gemini, so a "weak
                  // spot" may be the key being wrong rather than the student.
                  <Badge size="sm" tone="warning" title="A backup model wrote this quiz's answer key, and it is unverified.">
                    Unverified key
                  </Badge>
                ) : null}
                {group.questions.length > 0 ? (
                  <Button
                    size="sm"
                    variant={group.quizSetId === firstWithQuestions ? "primary" : "secondary"}
                    onClick={() => setDrillingSetId(group.quizSetId)}
                  >
                    Practice these {group.questions.length}
                  </Button>
                ) : null}
                <Link
                  href={`/quizzes?set=${encodeURIComponent(group.quizSetId)}&start=1`}
                  className={buttonVariants({ variant: "secondary", size: "sm" })}
                >
                  Retake quiz
                </Link>
              </div>
            </div>

            {group.questions.length > 0 ? (
              <ul>
                {group.questions.map((question) => {
                  const missRate = Math.round((question.timesMissed / question.timesAsked) * 100);

                  return (
                    <li
                      key={question.id}
                      className="grid gap-x-4 gap-y-2 border-t border-border px-4 py-3 sm:grid-cols-[minmax(0,1fr)_120px] sm:items-center"
                    >
                      <div className="flex min-w-0 flex-col gap-1">
                        <p className="text-foreground">{question.prompt}</p>
                        <p className="text-meta text-faint">
                          <span className={question.state === "repeat" ? "text-foreground" : undefined}>
                            {stateLabels[question.state]}
                          </span>{" "}
                          · missed {question.timesMissed} of {question.timesAsked}{" "}
                          {question.timesAsked === 1 ? "try" : "tries"}
                        </p>
                      </div>
                      {/* How reliably this one goes wrong, which is what decides
                          whether it is worth drilling before the others. */}
                      <div className="flex items-center gap-2">
                        <div
                          role="img"
                          aria-label={`Missed ${missRate}% of the time`}
                          className="h-1 flex-1 overflow-hidden rounded-[2px] bg-border-strong"
                        >
                          <div className="h-full bg-foreground" style={{ width: `${missRate}%` }} />
                        </div>
                        <span className="w-9 text-right font-mono text-label text-faint">{missRate}%</span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}
