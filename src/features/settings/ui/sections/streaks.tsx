import { Button } from "@/src/ui/button";
import {
  PreferenceSegmented,
  PreferenceSelect,
} from "@/src/features/settings/ui/settings-controls";
import {
  SettingsRow,
  SettingsSection,
  SettingsValue,
} from "@/src/features/settings/ui/settings-primitives";
import {
  STREAK_COUNTS_AS_OPTIONS,
  WEEKLY_GOAL_OPTIONS,
  type StreakCountsAs,
} from "@/src/features/settings/domain/defaults";

export function StreaksSection({
  timeZone,
  weeklyGoalDays,
  streakCountsAs,
}: {
  timeZone: string;
  weeklyGoalDays: number;
  streakCountsAs: StreakCountsAs;
}) {
  return (
    <SettingsSection
      id="streaks"
      title="Streaks & goals"
      description="What lights a day on your streak, and how many make a complete week."
    >
      {/* Real, and load-bearing enough to repeat here rather than leaving it
          buried in General: the streak is entirely made of "what day was
          that?", which has no answer without a zone. */}
      <SettingsRow
        label="Day boundary"
        description="Study activity is grouped by your local calendar day. Change it in General."
        control={<SettingsValue>Midnight, {timeZone}</SettingsValue>}
      />

      <SettingsRow
        label="Weekly goal"
        description="How many active days make a complete week."
        control={
          <PreferenceSelect
            field="weeklyGoalDays"
            label="Weekly goal"
            value={String(weeklyGoalDays)}
            options={WEEKLY_GOAL_OPTIONS}
          />
        }
      />

      {/* Worth saying that this reaches backwards: it filters the same query
          the grid is drawn from, so choosing "review only" redraws the whole
          year, not just the days from here on. Nothing is deleted by it, which
          is why the row can be an ordinary save-on-change control. */}
      <SettingsRow
        label="What counts as active"
        description="Whether generating material keeps the streak alive, or only reviewing does. Changing this redraws days you have already studied."
        control={
          <PreferenceSegmented
            field="streakCountsAs"
            label="What counts as active"
            value={streakCountsAs}
            options={STREAK_COUNTS_AS_OPTIONS}
          />
        }
      />

      {/* Left disabled rather than dropped. A freeze needs a balance to spend
          from, a rule that earns it, and a ledger of what was spent when —
          none of which exist, and none of which a toggle can stand in for. The
          copy says so outright instead of implying it is a release away. */}
      <SettingsRow
        label="Streak freeze"
        description="Not built yet. Covering a missed day means earning and spending freezes, which needs a balance to draw on rather than a switch."
        control={
          <Button variant="secondary" size="sm" disabled>
            Coming later
          </Button>
        }
      />
    </SettingsSection>
  );
}
