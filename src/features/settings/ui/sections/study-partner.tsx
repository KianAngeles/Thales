import {
  PreferenceSegmented,
  PreferenceToggle,
} from "@/src/features/settings/ui/settings-controls";
import {
  SettingsRow,
  SettingsSection,
  SettingsSegmented,
} from "@/src/features/settings/ui/settings-primitives";
import {
  AI_PROVIDER_OPTIONS,
  GROUNDING_OPTIONS,
  type GroundingLevel,
  type PreferredProvider,
} from "@/src/features/settings/domain/defaults";

export function StudyPartnerSection({
  preferredProvider,
  openRouterOn,
  floatingAskWidget,
  askAboutSelection,
  grounding,
}: {
  preferredProvider: PreferredProvider;
  openRouterOn: boolean;
  floatingAskWidget: boolean;
  askAboutSelection: boolean;
  grounding: GroundingLevel;
}) {
  return (
    <SettingsSection
      id="study-partner"
      title="Study Partner"
      description="Which model answers, and where the assistant appears."
    >
      {/* The order only. Every provider stays in the chain behind this one,
          so a model that is rate limited still falls through to the next
          rather than failing the message. */}
      <SettingsRow
        label="Preferred model"
        description="Tried first. Thales falls back to the others if it is unavailable or cannot read the document."
        control={
          <PreferenceSegmented
            field="preferredProvider"
            label="Preferred model"
            value={preferredProvider}
            options={AI_PROVIDER_OPTIONS.filter(({ value }) => openRouterOn || value !== "OPENROUTER")}
          />
        }
      />

      <SettingsRow
        label="Floating ask button"
        description="A small ask button docked in the bottom-right corner of every page."
        control={
          <PreferenceToggle
            field="floatingAskWidget"
            label="Floating ask button"
            checked={floatingAskWidget}
          />
        }
      />

      <SettingsRow
        label="Ask about a selection"
        description="Show a shortcut when you select text on a document or summary."
        control={
          <PreferenceToggle
            field="askAboutSelection"
            label="Ask about a selection"
            checked={askAboutSelection}
          />
        }
      />

      {/* Left disabled rather than dropped. A conversation's mode is decided
          by where it was started — the page you were on, or the document you
          came in from — and "start attached to a document" cannot say which
          document without the app picking one for you. The copy says that
          rather than implying a switch is a release away. */}
      <SettingsRow
        label="Default chat mode"
        description="Decided by where you start. Opening chat from a document attaches it; starting from the sidebar does not. There is no default to set until there is a document to default to."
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
        description="How far a reply may stray from the document it is attached to. Applies only to a chat with a document attached."
        control={
          <PreferenceSegmented
            field="grounding"
            label="Grounding"
            value={grounding}
            options={GROUNDING_OPTIONS}
          />
        }
      />
    </SettingsSection>
  );
}
