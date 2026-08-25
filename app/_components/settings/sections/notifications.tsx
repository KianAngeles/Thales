import {
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsToggle,
} from "@/app/_components/settings/settings-primitives";

export function NotificationsSection() {
  return (
    <SettingsSection
      title="Notifications"
      description="Nothing is sent today — Thales has no mail or push delivery behind it yet. These are the reminders worth having once it does."
      comingSoon
    >
      <SettingsRow
        label="Daily review reminder"
        description="A nudge when cards are due."
        control={<SettingsToggle label="Daily review reminder" disabled />}
      />

      <SettingsRow
        label="Reminder time"
        description="Sent in your local time zone."
        control={
          <SettingsSelect
            label="Reminder time"
            value="19"
            disabled
            options={[
              { value: "8", label: "8:00" },
              { value: "12", label: "12:00" },
              { value: "19", label: "19:00" },
              { value: "21", label: "21:00" },
            ]}
          />
        }
      />

      <SettingsRow
        label="Streak at risk"
        description="A warning when the day is nearly over and nothing has been studied."
        control={<SettingsToggle label="Streak at risk" disabled />}
      />

      <SettingsRow
        label="Weekly summary"
        description="What you covered, where you scored worst, and what is due next week."
        control={<SettingsToggle label="Weekly summary" disabled />}
      />

      <SettingsRow
        label="Product updates"
        description="Occasional mail about new features. Never more than monthly."
        control={<SettingsToggle label="Product updates" disabled />}
      />
    </SettingsSection>
  );
}
