import {
  SettingsRow,
  SettingsSection,
  SettingsSegmented,
  SettingsToggle,
} from "@/app/_components/settings/settings-primitives";

// Model choice is decided server-side today by a fallback chain the student
// never sees. The options below are the three AiProvider values.
export function StudyPartnerSection() {
  return (
    <SettingsSection
      title="Study Partner"
      description="Which model answers, and where the assistant is allowed to appear."
      comingSoon
    >
      <SettingsRow
        label="Preferred model"
        description="Tried first. Thales falls back to the others if it is unavailable or cannot read the document."
        control={
          <SettingsSegmented
            label="Preferred model"
            value="gemini"
            disabled
            options={[
              { value: "gemini", label: "Gemini" },
              { value: "groq", label: "Groq" },
              { value: "openrouter", label: "OpenRouter" },
            ]}
          />
        }
      />

      <SettingsRow
        label="Floating ask widget"
        description="The helper docked in the bottom-right corner of every page."
        control={<SettingsToggle label="Floating ask widget" checked disabled />}
      />

      <SettingsRow
        label="Ask about a selection"
        description="Show a shortcut when you select text on a document or summary."
        control={
          <SettingsToggle label="Ask about a selection" checked disabled />
        }
      />

      <SettingsRow
        label="Default chat mode"
        description="Whether a new conversation starts attached to a document or open-ended."
        control={
          <SettingsSegmented
            label="Default chat mode"
            value="general"
            disabled
            options={[
              { value: "general", label: "General" },
              { value: "document", label: "Document" },
            ]}
          />
        }
      />

      <SettingsRow
        label="Grounding"
        description="How far a reply may stray from the document it is attached to."
        control={
          <SettingsSegmented
            label="Grounding"
            value="balanced"
            disabled
            options={[
              { value: "strict", label: "Strict" },
              { value: "balanced", label: "Balanced" },
              { value: "open", label: "Open" },
            ]}
          />
        }
      />
    </SettingsSection>
  );
}
