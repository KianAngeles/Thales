"use client";

import { SettingsRow } from "@/src/features/settings/ui/settings-primitives";
import {
  PreferenceSelect,
  PreferenceSwitch,
  usePreferenceControl,
} from "@/src/features/settings/ui/settings-controls";
import { REMINDER_HOUR_OPTIONS } from "@/src/features/settings/domain/defaults";

// The daily reminder and the hour it would be sent at, as one component.
//
// They are two rows on the page but one decision: an hour means nothing while
// the reminder is off, so the select is gated on the toggle. That gate has to
// read the toggle's *optimistic* value — the section is server-rendered, so
// reading the stored value instead would leave the select live for the length
// of a round trip after the user has already switched the reminder off.
//
// Sharing the control is what makes that exact rather than approximate. One
// `usePreferenceControl` call, two readers: the switch renders it, the select
// gates on it, and a failed write snaps both back together.

export function NotificationReminderRows({
  dailyReviewReminder,
  reminderHour,
}: {
  dailyReviewReminder: boolean;
  reminderHour: number;
}) {
  const reminder = usePreferenceControl(
    "dailyReviewReminder",
    dailyReviewReminder ? "true" : "false",
  );
  const isOn = reminder.optimisticValue === "true";

  return (
    // A fragment, so the rows stay siblings of the rest of the section and the
    // `first:` border rule in SettingsRow still counts from the real first row.
    <>
      <SettingsRow
        label="Daily review reminder"
        description="A nudge when cards are due."
        control={
          <PreferenceSwitch control={reminder} label="Daily review reminder" />
        }
      />

      <SettingsRow
        label="Reminder time"
        description="The hour it would go out, read in your time zone."
        control={
          <PreferenceSelect
            field="reminderHour"
            label="Reminder time"
            value={String(reminderHour)}
            options={REMINDER_HOUR_OPTIONS}
            disabled={!isOn}
          />
        }
      />
    </>
  );
}
