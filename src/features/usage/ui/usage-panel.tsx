import { ProgressBar } from "@/src/ui/usage-meter";
import { formatOpening, googleAiLine } from "@/src/features/usage/domain/gemini-day";
import { bandLabels, usageTooltip } from "@/src/features/usage/domain/limits";
import type { UsageSnapshot } from "@/src/features/usage/domain/types";
import { WeeklyUsageChart } from "@/src/features/usage/ui/weekly-usage-chart";
import type { WeeklyUsage } from "@/src/features/usage/domain/weekly-usage";
import { featureGroups, groupLabels, type UsageGroup } from "@/src/features/usage/domain/usage-groups";

// The usage card on the settings page. A server component: settings already
// reads its data directly, and this card never has to react to anything
// mid-page the way the sidebar meter does.

export function UsagePanel({
  usage,
  timeZone,
  weekly,
  nextProvider,
}: {
  usage: UsageSnapshot;
  /**
   * The student's zone, not the runtime's. This renders on the server, where
   * leaving the zone to the formatter meant a deployment in UTC told a Manila
   * user their day resets at 4:00 PM.
   */
  timeZone: string;
  weekly: WeeklyUsage;
  /** Who replies once Google's requests are used up, or null for nobody. */
  nextProvider: string | null;
}) {
  const resets = new Date(usage.resetsAt);
  const resetTime = Number.isNaN(resets.getTime())
    ? "midnight"
    : resets.toLocaleTimeString(undefined, {
        timeZone,
        hour: "numeric",
        minute: "2-digit",
      });
  // The bar shows credits, the thing the headline counts. Google's requests are
  // a separate limit, named in words underneath: when they run out, another
  // provider replies and the credits go on counting.
  const creditPercent =
    usage.allowanceCredits > 0 ? (usage.usedCredits / usage.allowanceCredits) * 100 : 100;
  const { googleAi } = usage;
  const low = usage.band === "nearing" || usage.band === "reached";

  const totals = new Map<UsageGroup, number>();
  for (const row of usage.breakdown) {
    const group = featureGroups[row.feature];
    totals.set(group, (totals.get(group) ?? 0) + row.credits);
  }

  return (
    <div className="flex flex-col gap-3 rounded-panel border border-border px-4 py-3.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className={"font-mono text-figure font-medium tabular-nums " + (low ? "text-warning" : "text-foreground")}>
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

      <dl aria-label="Where today's credits went" className="flex flex-col gap-1.5 pt-1 text-ui">
        {groupLabels.map(([group, label]) => (
          <div key={group} className="flex items-baseline justify-between gap-4">
            <dt className="text-muted">{label}</dt>
            <dd className="font-mono tabular-nums text-foreground">
              {(totals.get(group) ?? 0).toLocaleString()}
            </dd>
          </div>
        ))}
      </dl>

      <WeeklyUsageChart weekly={weekly} />

      <div className="flex flex-col gap-1 text-label leading-normal text-faint">
        <p>
          {`Credits reset at ${resetTime} in your time zone.`}
          {googleAi ? ` Google AI starts again at ${formatOpening(new Date(googleAi.opensAt), timeZone)}.` : null}
          {" "}Every action shows its &ldquo;up to&rdquo; cost before it runs.
        </p>
        <p>
          {googleAi ? googleAiLine(googleAi) : null}
          {googleAi && nextProvider && (googleAi.used >= googleAi.share || googleAi.left === 0)
            ? ` Replies now use ${nextProvider}.`
            : null}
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
