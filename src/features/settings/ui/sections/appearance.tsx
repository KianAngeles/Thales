import {
  SettingsRow,
  SettingsSection,
} from "@/src/features/settings/ui/settings-primitives";
import {
  PreferenceSegmented,
  PreferenceToggle,
} from "@/src/features/settings/ui/settings-controls";
import { ThemeTiles } from "@/src/features/settings/ui/theme-tiles";
import {
  DENSITY_OPTIONS,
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
      id="appearance"
      title="Appearance"
      description="How Thales looks. System follows your operating system, and a chosen theme is right on the first paint."
      before={<ThemeTiles theme={theme} />}
    >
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
