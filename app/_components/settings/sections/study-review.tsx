import { Button } from "@/app/_components/ui/button";
import {
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsSegmented,
  SettingsToggle,
} from "@/app/_components/settings/settings-primitives";

// The four quiz rows mirror the choices QuizModeChooser puts in front of you
// every single time you start a quiz, and then forgets. Remembering them here
// is the most obvious setting this app is missing.
export function StudyReviewSection() {
  return (
    <SettingsSection
      title="Study & review"
      description="Defaults for flashcard scheduling and for starting a quiz. Today both are decided per session and never remembered."
      comingSoon
    >
      <SettingsRow
        label="Daily review target"
        description="How many due cards make a finished day."
        control={
          <SettingsSelect
            label="Daily review target"
            value="20"
            disabled
            options={[
              { value: "10", label: "10 cards" },
              { value: "20", label: "20 cards" },
              { value: "50", label: "50 cards" },
              { value: "0", label: "No limit" },
            ]}
          />
        }
      />

      <SettingsRow
        label="New cards per day"
        description="Caps how many freshly generated cards enter the rotation at once."
        control={
          <SettingsSelect
            label="New cards per day"
            value="10"
            disabled
            options={[
              { value: "5", label: "5" },
              { value: "10", label: "10" },
              { value: "20", label: "20" },
              { value: "0", label: "No limit" },
            ]}
          />
        }
      />

      <SettingsRow
        label="Default quiz mode"
        description="Standard shows every question at once; flashcard goes one at a time."
        control={
          <SettingsSegmented
            label="Default quiz mode"
            value="standard"
            disabled
            options={[
              { value: "standard", label: "Standard" },
              { value: "flashcard", label: "Flashcard" },
            ]}
          />
        }
      />

      <SettingsRow
        label="Default quiz length"
        description="Shorter runs are offered whenever the quiz has more questions than this."
        control={
          <SettingsSegmented
            label="Default quiz length"
            value="all"
            disabled
            options={[
              { value: "5", label: "5" },
              { value: "10", label: "10" },
              { value: "20", label: "20" },
              { value: "all", label: "All" },
            ]}
          />
        }
      />

      <SettingsRow
        label="Shuffle questions"
        description="Repeating a quiz in a fixed order teaches choice positions rather than the material."
        control={<SettingsToggle label="Shuffle questions" checked disabled />}
      />

      <SettingsRow
        label="Reveal answers as you go"
        description="Check each answer before moving on, instead of scoring at the end."
        control={<SettingsToggle label="Reveal answers as you go" disabled />}
      />

      <SettingsRow
        label="Reset scheduling"
        description="Sends every card back to its first review. Your decks and edits are kept."
        control={
          <Button variant="danger" size="sm" disabled>
            Reset all cards
          </Button>
        }
      />
    </SettingsSection>
  );
}
