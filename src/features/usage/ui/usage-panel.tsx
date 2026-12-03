import { UsageFeature } from "@prisma/client";
import { ProgressBar } from "@/src/ui/usage-meter";
import { bandLabels, usageTooltip } from "@/src/features/usage/domain/limits";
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
  const resetTime = Number.isNaN(resets.getTime())
    ? "midnight"
    : resets.toLocaleTimeString(undefined, {
        timeZone,
        hour: "numeric",
        minute: "2-digit",
      });
  // The bar shows credits, the thing the headline counts. Gemini requests are
  // a second cap, named in words underneath rather than folded into one bar
  // that could read full while most of the credits are left.
  const creditPercent =
    usage.allowanceCredits > 0 ? (usage.usedCredits / usage.allowanceCredits) * 100 : 100;
  const low = usage.band === "nearing" || usage.band === "reached";

  return (
    <div className="space-y-3.5 py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="flex items-baseline gap-2">
          <span className={"font-mono text-[24px] font-medium tabular-nums " + (low ? "text-warning" : "text-foreground")}>
            {usage.remainingCredits.toLocaleString()}
          </span>
          <span className="text-ui text-muted">
            of {usage.allowanceCredits.toLocaleString()} credits left today
          </span>
        </p>
        <span className="rounded-[4px] border border-border-strong px-1.5 text-label text-faint">
          {bandLabels[usage.band]}
        </span>
      </div>

      <ProgressBar
        percent={creditPercent}
        label="Credits used today"
        valueText={`${usage.usedCredits.toLocaleString()} of ${usage.allowanceCredits.toLocaleString()} credits used today`}
        trackClassName="bg-border-strong"
        fillClassName={low ? "bg-warning" : "bg-foreground"}
      />

      {usage.breakdown.length > 0 ? (
        <div className="overflow-hidden rounded-panel border border-border">
          <table className="w-full text-ui">
            <caption className="sr-only">Where today&apos;s credits went</caption>
            <thead className="bg-surface text-label text-faint">
              <tr>
                <th scope="col" className="px-3.5 py-2 text-left font-normal">Used for</th>
                <th scope="col" className="w-24 px-3.5 py-2 text-right font-normal">Today</th>
              </tr>
            </thead>
            <tbody>
              {usage.breakdown.map((row) => (
                <tr key={row.feature} className="border-t border-border">
                  <td className="px-3.5 py-2.5 text-foreground">{featureLabels[row.feature]}</td>
                  <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-foreground">
                    {row.credits.toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-ui text-faint">Nothing has used credits today.</p>
      )}

      <div className="space-y-1 text-meta leading-normal text-faint">
        <p>
          Resets at {resetTime} in your time zone. Every action shows its &ldquo;up to&rdquo; cost before it runs.
        </p>
        <p>
          {`Gemini requests: ${usage.geminiRequests.toLocaleString()} of ${usage.geminiRequestAllowance.toLocaleString()} used today.`}
          {/* Omitted rather than guessed: the forecast is the mean of recent
              turns, and with only a couple to average it would be a number
              dressed up as a measurement. */}
          {usage.estimatedRequestsRemaining === null
            ? null
            : ` About ${usage.estimatedRequestsRemaining} chat ${usage.estimatedRequestsRemaining === 1 ? "message" : "messages"} left.`}
        </p>
        <p>{usageTooltip}</p>
      </div>
    </div>
  );
}
