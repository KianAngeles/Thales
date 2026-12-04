import { UsageFeature } from "@prisma/client";
import { ProgressBar } from "@/src/ui/usage-meter";
import { bandLabels, usageTooltip } from "@/src/features/usage/domain/limits";
import type { UsageSnapshot } from "@/src/features/usage/domain/types";

// The usage card on the settings page. A server component: settings already
// reads its data directly, and this card never has to react to anything
// mid-page the way the sidebar meter does.

type UsageGroup = "research-writing" | "chat" | "study-material" | "sources";

// Today's credits in four lines a student can read at a glance, always all
// four so an unused one reads as 0 rather than going missing. Every feature
// has to name a group, so a new one cannot drop out of the total unnoticed.
const featureGroups: Record<UsageFeature, UsageGroup> = {
  // Every Research generation that produces prose: the question coach, the
  // outline, draft and critique passes.
  [UsageFeature.RESEARCH_WRITING]: "research-writing",
  [UsageFeature.CHAT]: "chat",
  [UsageFeature.SUMMARY]: "study-material",
  [UsageFeature.FLASHCARDS]: "study-material",
  [UsageFeature.QUIZ]: "study-material",
  [UsageFeature.COLLECTION_QUIZ]: "study-material",
  [UsageFeature.REMEDIATION_FLASHCARDS]: "study-material",
  [UsageFeature.RESEARCH_SOURCE_CARD]: "sources",
  [UsageFeature.RESEARCH_SOURCE_METADATA]: "sources",
  [UsageFeature.RESEARCH_SYNTHESIS]: "sources",
};

const groupLabels: ReadonlyArray<[UsageGroup, string]> = [
  ["research-writing", "Research writing"],
  ["chat", "Chat replies"],
  ["study-material", "Summaries, flashcards and quizzes"],
  ["sources", "Source cards, citations and synthesis"],
];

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

      <div className="flex flex-col gap-1 text-label leading-normal text-faint">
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
