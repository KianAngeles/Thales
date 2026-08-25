import {
  SettingsRow,
  SettingsSection,
  SettingsSegmented,
  SettingsToggle,
} from "@/app/_components/settings/settings-primitives";

export function AppearanceSection() {
  return (
    <SettingsSection
      title="Appearance"
      description="Thales currently follows your operating system's light or dark setting. These controls are the shape a real theme picker would take."
      comingSoon
    >
      <SettingsRow
        label="Theme"
        description="How Thales looks on this device."
        control={
          <SettingsSegmented
            label="Theme"
            value="system"
            disabled
            options={[
              { value: "system", label: "System" },
              { value: "light", label: "Light" },
              { value: "dark", label: "Dark" },
            ]}
          />
        }
      />

      <SettingsRow
        label="Density"
        description="Comfortable leaves more air between rows; compact fits more on screen."
        control={
          <SettingsSegmented
            label="Density"
            value="comfortable"
            disabled
            options={[
              { value: "comfortable", label: "Comfortable" },
              { value: "compact", label: "Compact" },
            ]}
          />
        }
      />

      <SettingsRow
        label="Reduce motion"
        description="Skip the chat typing animation and the streak grid's entrance."
        control={<SettingsToggle label="Reduce motion" disabled />}
      />
    </SettingsSection>
  );
}
