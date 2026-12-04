"use client";

import { UsageMeter } from "@/src/ui/usage-meter";
import { useUsage } from "@/src/features/usage/ui/usage-context";
import { bandLabels, usageTooltip } from "@/src/features/usage/domain/limits";

/**
 * How much of today's AI allowance is left, sat above the account menu.
 *
 * Shows the percentage as a number as well as a bar: the band colour is a
 * second reading of the same fact, never the only one.
 */
export function UsageSummary() {
  const { usage } = useUsage();

  if (!usage) {
    return null;
  }

  return (
    <div className="px-3 py-2.5" title={usageTooltip}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-ui font-semibold text-foreground">Usage</span>
        <span className="text-ui font-semibold text-foreground tabular-nums">
          {usage.percent}%
        </span>
      </div>

      <UsageMeter
        percent={usage.percent}
        band={usage.band}
        className="mt-2"
      />

      <p className="mt-2 text-meta leading-5 text-muted">
        {bandLabels[usage.band]} &middot; resets {formatResetClock(usage.resetsAt)}
      </p>
    </div>
  );
}

/**
 * "at 00:00" rather than a countdown: this sits in a menu that can stay open,
 * and a number that silently goes stale reads worse than a clock time.
 */
function formatResetClock(resetsAt: string) {
  const resets = new Date(resetsAt);

  if (Number.isNaN(resets.getTime())) {
    return "at midnight";
  }

  return `at ${resets.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  })}`;
}
