import {
  SettingsRow,
  SettingsSection,
} from "@/src/features/settings/ui/settings-primitives";
import {
  PreferenceSegmented,
  PreferenceSelect,
} from "@/src/features/settings/ui/settings-controls";
import {
  LANGUAGE_OPTIONS,
  START_PAGE_OPTIONS,
  TIME_ZONE_AUTO,
  WEEK_START_OPTIONS,
  getTimeZoneOptions,
  type Language,
  type StartPage,
  type WeekStart,
} from "@/src/features/settings/domain/defaults";

export function GeneralSection({
  timeZone,
  timeZoneAuto,
  language,
  startPage,
  weekStartsOn,
}: {
  timeZone: string;
  timeZoneAuto: boolean;
  language: Language;
  startPage: StartPage;
  weekStartsOn: WeekStart;
}) {
  // Built here on the server and handed down as props. The browser's zone list
  // can differ from Node's, so letting the client compute its own would risk a
  // hydration mismatch on a select with several hundred options.
  const timeZoneOptions = getTimeZoneOptions(timeZone);

  return (
    <SettingsSection
      id="general"
      title="General"
      description="How the workspace behaves before you have picked anything."
    >
      {/* Auto by default: the browser reports a zone on every load and
          TimeZoneSync stores it. Choosing one by hand switches that off, which
          is the only thing that keeps the choice from being overwritten on the
          next page view. */}
      <SettingsRow
        label="Time zone"
        description="Decides which day study activity lands on in the streak grid. Auto-detect follows this browser."
        control={
          <PreferenceSelect
            field="timeZone"
            label="Time zone"
            value={timeZoneAuto ? TIME_ZONE_AUTO : timeZone}
            options={timeZoneOptions}
          />
        }
      />

      <SettingsRow
        label="Language"
        description="Interface language. English is the only option today; generated study material follows the document."
        control={
          <PreferenceSelect
            field="language"
            label="Language"
            value={language}
            options={LANGUAGE_OPTIONS}
          />
        }
      />

      <SettingsRow
        label="Start page"
        description="Where Thales opens when you sign in. Following a link into the app still takes you to the link."
        control={
          <PreferenceSegmented
            field="startPage"
            label="Start page"
            value={startPage}
            options={START_PAGE_OPTIONS}
          />
        }
      />

      <SettingsRow
        label="Week starts on"
        description="Changes how the streak grid is grouped into weeks."
        control={
          <PreferenceSegmented
            field="weekStartsOn"
            label="Week starts on"
            value={weekStartsOn}
            options={WEEK_START_OPTIONS}
          />
        }
      />
    </SettingsSection>
  );
}
