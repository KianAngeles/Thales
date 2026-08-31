import {
  SettingsRow,
  SettingsSection,
} from "@/src/features/settings/ui/settings-primitives";
import {
  PreferenceSegmented,
  PreferenceToggle,
} from "@/src/features/settings/ui/settings-controls";
import {
  DENSITY_OPTIONS,
  THEME_OPTIONS,
  type Density,
  type Theme,
} from "@/src/features/settings/domain/defaults";

export function AppearanceSection({
  theme,
  density,
  reduceMotion,
}: {
  theme: Theme;
  density: Density;
  reduceMotion: boolean;
}) {
  return (
    <SettingsSection
      title="Appearance"
      description="How Thales looks. Applied on the server, so a chosen theme is already correct on the first paint rather than arriving a moment later."
    >
      <SettingsRow
        label="Theme"
        description="System follows your operating system. Light and dark override it."
        control={
          <PreferenceSegmented
            field="theme"
            label="Theme"
            value={theme}
            options={THEME_OPTIONS}
          />
        }
      />

      <SettingsRow
        label="Density"
        description="Comfortable leaves more air between rows; compact fits more on screen. Spacing only — text stays the same size."
        control={
          <PreferenceSegmented
            field="density"
            label="Density"
            value={density}
            options={DENSITY_OPTIONS}
          />
        }
      />

      <SettingsRow
        label="Reduce motion"
        description="Skip the chat typing animation, the streak grid's entrance, and the study context transition. Already skipped if your system asks for reduced motion."
        control={
          <PreferenceToggle
            field="reduceMotion"
            label="Reduce motion"
            checked={reduceMotion}
          />
        }
      />
    </SettingsSection>
  );
}
