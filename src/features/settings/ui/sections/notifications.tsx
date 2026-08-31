import {
  SettingsRow,
  SettingsSection,
} from "@/src/features/settings/ui/settings-primitives";
import { NotificationReminderRows } from "@/src/features/settings/ui/notification-reminder-rows";
import { PreferenceToggle } from "@/src/features/settings/ui/settings-controls";

export function NotificationsSection({
  dailyReviewReminder,
  reminderHour,
  streakAtRisk,
  weeklySummary,
  productUpdates,
}: {
  dailyReviewReminder: boolean;
  reminderHour: number;
  streakAtRisk: boolean;
  weeklySummary: boolean;
  productUpdates: boolean;
}) {
  return (
    // No `Coming soon` badge: every control here is live and every choice is
    // kept. What is missing is delivery, not the setting, and the badge said
    // the opposite — that the controls were a mock-up. The description carries
    // the real caveat instead, because it is the one thing a user needs to
    // know before spending a minute on this screen.
    <SettingsSection
      title="Notifications"
      description="Saved, but not delivered yet — there is no mail or push behind Thales today. Setting these now means the reminders are already the way you want them the day there is."
    >
      <NotificationReminderRows
        dailyReviewReminder={dailyReviewReminder}
        reminderHour={reminderHour}
      />

      <SettingsRow
        label="Streak at risk"
        description="A warning when the day is nearly over and nothing has been studied."
        control={
          <PreferenceToggle
            field="streakAtRisk"
            label="Streak at risk"
            checked={streakAtRisk}
          />
        }
      />

      <SettingsRow
        label="Weekly summary"
        description="What you covered, where you scored worst, and what is due next week."
        control={
          <PreferenceToggle
            field="weeklySummary"
            label="Weekly summary"
            checked={weeklySummary}
          />
        }
      />

      <SettingsRow
        label="Product updates"
        description="Occasional mail about new features. Never more than monthly."
        control={
          <PreferenceToggle
            field="productUpdates"
            label="Product updates"
            checked={productUpdates}
          />
        }
      />
    </SettingsSection>
  );
}
