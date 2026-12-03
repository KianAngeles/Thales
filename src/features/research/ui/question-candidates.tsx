"use client";

import { FEASIBILITY_LABELS } from "@/src/features/research/domain/labels";
import type {
  Feasibility,
  QuestionCandidate,
} from "@/src/features/research/domain/question";
import { Badge } from "@/src/ui/badge";

// The candidates, each with what it costs.
//
// The trade-off is the point of showing three to five rather than one. A
// student handed a single "better question" learns that their topic was wrong;
// a student handed three with their trade-offs stated learns what the choice
// is actually between, which is the thing they will have to defend.

const feasibilityTones: Record<Feasibility, "success" | "neutral" | "warning"> = {
  STRONG: "success",
  // Not `error`. A demanding question is not a mistake, and a red flag beside
  // the most interesting option would push every student to the safe one.
  MODERATE: "neutral",
  WEAK: "warning",
};

export function QuestionCandidates({
  candidates,
  onUse,
}: {
  candidates: QuestionCandidate[];
  /** Hands the question to the editor, where it can still be rewritten. */
  onUse: (question: string) => void;
}) {
  return (
    <ol className="space-y-3">
      {candidates.map((candidate) => (
        <li
          key={candidate.question}
          className="rounded-panel border border-border bg-surface p-[18px]"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <p className="text-wrap-balance min-w-0 flex-[1_1_16rem] wrap-anywhere text-reading leading-8 text-foreground">
              {candidate.question}
            </p>
            <Badge size="sm" tone={feasibilityTones[candidate.feasibility]}>
              {FEASIBILITY_LABELS[candidate.feasibility]}
            </Badge>
          </div>

          {candidate.tradeOff ? (
            <p className="mt-2.5 text-ui leading-7 text-muted">
              {candidate.tradeOff}
            </p>
          ) : null}

          <button
            type="button"
            onClick={() => onUse(candidate.question)}
            className="mt-3.5 text-ui font-medium text-foreground underline decoration-border-stronger underline-offset-4 transition-colors hover:decoration-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Start from this question
          </button>
        </li>
      ))}
    </ol>
  );
}
