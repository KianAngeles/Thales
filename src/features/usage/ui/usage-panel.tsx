import { UsageFeature } from "@prisma/client";
import { Badge } from "@/src/ui/badge";
import { Card, CardDescription, CardTitle } from "@/src/ui/card";
import { UsageMeter } from "@/src/ui/usage-meter";
import { bandLabels, usageTooltip, type UsageBand } from "@/src/features/usage/domain/limits";
import type { UsageSnapshot } from "@/src/features/usage/domain/types";

// A server component: /settings already reads its data directly, and this
// panel never has to react to anything mid-page the way the sidebar meter
// does.

const featureLabels: Record<UsageFeature, string> = {
  [UsageFeature.CHAT]: "Chat",
  [UsageFeature.SUMMARY]: "Summaries",
  [UsageFeature.FLASHCARDS]: "Flashcards",
  [UsageFeature.QUIZ]: "Quizzes",
  [UsageFeature.COLLECTION_QUIZ]: "Collection quizzes",
  [UsageFeature.REMEDIATION_FLASHCARDS]: "Weak-spot flashcards",
  // Covers every Research generation that produces prose — the question coach
  // now, the outline and draft passes later. Named for what a student did
  // rather than for the phase, since the breakdown is read to answer "what
  // used my allowance today?".
  [UsageFeature.RESEARCH_WRITING]: "Research writing",
  [UsageFeature.RESEARCH_SOURCE_CARD]: "Research source cards",
  [UsageFeature.RESEARCH_SOURCE_METADATA]: "Research citation lookup",
  [UsageFeature.RESEARCH_SYNTHESIS]: "Research synthesis",
};

const bandTones: Record<UsageBand, "success" | "primary" | "warning" | "error"> = {
  low: "success",
  moderate: "primary",
  high: "primary",
  nearing: "warning",
  reached: "error",
};

export function UsagePanel({
  usage,
  timeZone,
}: {
  usage: UsageSnapshot;
  /**
   * The student's zone, not the runtime's. This renders on the server, where
   * leaving the zone to the formatter meant a deployment in UTC told a Manila
   * user their day resets at 4:00 PM.
   */
  timeZone: string;
}) {
  const resets = new Date(usage.resetsAt);

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <CardTitle>AI usage</CardTitle>
          <CardDescription className="mt-1 max-w-md">
            {usageTooltip}
          </CardDescription>
        </div>
        <Badge tone={bandTones[usage.band]}>{bandLabels[usage.band]}</Badge>
      </div>

      <div className="mt-6 flex items-baseline gap-3">
        <span className="font-serif text-4xl text-foreground tabular-nums">
          {usage.percent}%
        </span>
        <span className="text-sm text-muted">used today</span>
      </div>

      <UsageMeter percent={usage.percent} band={usage.band} className="mt-4" />

      <dl className="mt-6 grid gap-4 sm:grid-cols-3">
        <div>
          <dt className="text-xs uppercase tracking-[0.18em] text-muted">
            Remaining
          </dt>
          <dd className="mt-1 text-sm font-semibold text-foreground tabular-nums">
            {usage.remainingCredits.toLocaleString()} of{" "}
            {usage.allowanceCredits.toLocaleString()}
          </dd>
        </div>

        <div>
          <dt className="text-xs uppercase tracking-[0.18em] text-muted">
            Resets
          </dt>
          <dd className="mt-1 text-sm font-semibold text-foreground">
            {Number.isNaN(resets.getTime())
              ? "At midnight"
              : resets.toLocaleTimeString(undefined, {
                  timeZone,
                  hour: "numeric",
                  minute: "2-digit",
                })}
          </dd>
        </div>

        <div>
          <dt className="text-xs uppercase tracking-[0.18em] text-muted">
            Chat messages left
          </dt>
          <dd className="mt-1 text-sm font-semibold text-foreground tabular-nums">
            {/* Omitted rather than guessed: the forecast is the mean of recent
                turns, and with only a couple to average it would be a number
                dressed up as a measurement. */}
            {usage.estimatedRequestsRemaining === null
              ? "—"
              : `~${usage.estimatedRequestsRemaining}`}
          </dd>
        </div>
      </dl>

      {usage.breakdown.length > 0 ? (
        <div className="mt-6 border-t border-border/70 pt-4">
          <p className="text-xs uppercase tracking-[0.18em] text-muted">
            Where it went
          </p>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {usage.breakdown.map((row) => (
              <li
                key={row.feature}
                className="flex items-center justify-between gap-3 text-sm"
              >
                <span className="text-muted">{featureLabels[row.feature]}</span>
                <span className="font-semibold text-foreground tabular-nums">
                  {row.credits.toLocaleString()}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </Card>
  );
}
