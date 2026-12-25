import type { UsageFeature } from "@prisma/client";
import { featureGroups, groupLabels, type UsageGroup } from "./usage-groups";

// The week behind the settings card: seven local days, oldest first, today
// last. Pure numbers; the read that feeds it lives on the server.

export type WeeklyUsageRow = {
  dayKey: string;
  isToday: boolean;
  total: number;
  groups: Record<UsageGroup, number>;
};

export type WeeklyUsage = {
  rows: WeeklyUsageRow[];
  total: number;
  top: { group: UsageGroup; label: string; percent: number } | null;
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** Day keys are calendar dates, so the arithmetic is done on UTC dates with no zone involved. */
export function lastSevenDayKeys(todayKey: string): string[] {
  const today = Date.parse(`${todayKey}T00:00:00Z`);
  const keys: string[] = [];
  for (let back = 6; back >= 0; back--) {
    keys.push(new Date(today - back * DAY_MS).toISOString().slice(0, 10));
  }
  return keys;
}

function emptyGroups(): Record<UsageGroup, number> {
  return { "research-writing": 0, chat: 0, "study-material": 0, sources: 0 };
}

export function buildWeeklyUsage(
  todayKey: string,
  sums: readonly { dayKey: string; feature: UsageFeature; credits: number }[],
): WeeklyUsage {
  const rows: WeeklyUsageRow[] = lastSevenDayKeys(todayKey).map((dayKey) => ({
    dayKey,
    isToday: dayKey === todayKey,
    total: 0,
    groups: emptyGroups(),
  }));
  const byDay = new Map(rows.map((row) => [row.dayKey, row]));

  const weekGroups = emptyGroups();
  let total = 0;
  for (const sum of sums) {
    const row = byDay.get(sum.dayKey);
    if (!row) continue;
    const group = featureGroups[sum.feature];
    row.groups[group] += sum.credits;
    row.total += sum.credits;
    weekGroups[group] += sum.credits;
    total += sum.credits;
  }

  let top: WeeklyUsage["top"] = null;
  if (total > 0) {
    // Strictly greater, so a tie keeps the earlier group in label order.
    let best: [UsageGroup, string] | null = null;
    for (const entry of groupLabels) {
      if (!best || weekGroups[entry[0]] > weekGroups[best[0]]) best = entry;
    }
    if (best) {
      top = { group: best[0], label: best[1], percent: Math.round((weekGroups[best[0]] / total) * 100) };
    }
  }

  return { rows, total, top };
}
