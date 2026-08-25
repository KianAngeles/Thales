import {
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsSegmented,
  SettingsToggle,
  SettingsValue,
} from "@/app/_components/settings/settings-primitives";

export function StreaksSection({ timeZone }: { timeZone: string }) {
  return (
    <SettingsSection
      title="Streaks & goals"
      description="The streak grid on the dashboard is real; what counts toward it is not yet yours to decide."
      comingSoon
    >
      {/* Real, and load-bearing enough to repeat here rather than leaving it
          buried in General: the streak is entirely made of "what day was
          that?", which has no answer without a zone. */}
      <SettingsRow
        label="Day boundary"
        description="Study activity is grouped by your local calendar day. Change it in General."
        control={<SettingsValue>{timeZone}</SettingsValue>}
      />

      <SettingsRow
        label="Weekly goal"
        description="How many active days make a complete week."
        control={
          <SettingsSelect
            label="Weekly goal"
            value="5"
            disabled
            options={[
              { value: "3", label: "3 days" },
              { value: "5", label: "5 days" },
              { value: "7", label: "7 days" },
            ]}
          />
        }
      />

      <SettingsRow
        label="What counts as active"
        description="Whether generating material keeps the streak alive, or only reviewing does."
        control={
          <SettingsSegmented
            label="What counts as active"
            value="any"
            disabled
            options={[
              { value: "any", label: "Any activity" },
              { value: "review", label: "Review only" },
            ]}
          />
        }
      />

      <SettingsRow
        label="Streak freeze"
        description="Spend a freeze to cover a missed day instead of starting over."
        control={<SettingsToggle label="Streak freeze" disabled />}
      />
    </SettingsSection>
  );
}
