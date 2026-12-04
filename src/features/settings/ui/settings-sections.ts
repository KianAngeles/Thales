// The settings sections, in page order, and the group each belongs to.
//
// No "use client": the page reads it on the server to validate an old
// `?section=` link, and the section nav reads it in the browser.

export type SettingsSectionId =
  | "general"
  | "appearance"
  | "notifications"
  | "study-review"
  | "streaks"
  | "study-partner"
  | "research"
  | "account"
  | "usage"
  | "plan"
  | "data";

export type SettingsGroup = {
  label: string;
  sections: ReadonlyArray<{ id: SettingsSectionId; label: string }>;
};

// Labels are short on purpose: the nav is a fixed narrow column, and a
// wrapping item reads as two items.
export const SETTINGS_GROUPS: ReadonlyArray<SettingsGroup> = [
  {
    label: "Workspace",
    sections: [
      { id: "general", label: "General" },
      { id: "appearance", label: "Appearance" },
      { id: "notifications", label: "Notifications" },
    ],
  },
  {
    label: "Studying",
    sections: [
      { id: "study-review", label: "Study & review" },
      { id: "streaks", label: "Streaks & goals" },
      { id: "study-partner", label: "Study Partner" },
      { id: "research", label: "Research" },
    ],
  },
  {
    label: "Account",
    sections: [
      { id: "account", label: "Account" },
      { id: "usage", label: "Usage" },
      { id: "plan", label: "Plan & limits" },
      { id: "data", label: "Data & privacy" },
    ],
  },
];

export const SETTINGS_SECTION_IDS: ReadonlyArray<SettingsSectionId> =
  SETTINGS_GROUPS.flatMap((group) => group.sections.map((section) => section.id));

export function isSettingsSectionId(value: unknown): value is SettingsSectionId {
  return typeof value === "string" && (SETTINGS_SECTION_IDS as readonly string[]).includes(value);
}
