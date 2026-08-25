import {
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsSegmented,
  SettingsValue,
} from "@/app/_components/settings/settings-primitives";

export function GeneralSection({ timeZone }: { timeZone: string }) {
  return (
    <SettingsSection
      title="General"
      description="How the workspace behaves before you have picked anything in particular."
      comingSoon
    >
      {/* The one real row here. Not editable by design: the browser reports it
          on every load and TimeZoneSync writes it back, so a stored override
          would be overwritten on the next page view. */}
      <SettingsRow
        label="Time zone"
        description="Detected from this browser. Decides which day study activity lands on in the streak grid."
        control={<SettingsValue>{timeZone}</SettingsValue>}
      />

      <SettingsRow
        label="Language"
        description="Interface language. Generated study material follows the document."
        control={
          <SettingsSelect
            label="Language"
            value="en"
            disabled
            options={[{ value: "en", label: "English" }]}
          />
        }
      />

      <SettingsRow
        label="Start page"
        description="Where Thales opens when you sign in."
        control={
          <SettingsSelect
            label="Start page"
            value="dashboard"
            disabled
            options={[
              { value: "dashboard", label: "Dashboard" },
              { value: "documents", label: "Documents" },
              { value: "study-partner", label: "Study Partner" },
            ]}
          />
        }
      />

      <SettingsRow
        label="Week starts on"
        description="Changes how the streak grid is grouped into weeks."
        control={
          <SettingsSegmented
            label="Week starts on"
            value="mon"
            disabled
            options={[
              { value: "sun", label: "Sun" },
              { value: "mon", label: "Mon" },
            ]}
          />
        }
      />
    </SettingsSection>
  );
}
