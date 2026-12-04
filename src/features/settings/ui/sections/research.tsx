import { PreferenceSegmented } from "@/src/features/settings/ui/settings-controls";
import {
  SettingsRow,
  SettingsSection,
} from "@/src/features/settings/ui/settings-primitives";
import {
  RESEARCH_DRAFT_MODE_OPTIONS,
  type ResearchDraftMode,
} from "@/src/features/settings/domain/defaults";

export function ResearchSection({
  researchDraftMode,
}: {
  researchDraftMode: ResearchDraftMode;
}) {
  return (
    <SettingsSection
      id="research"
      title="Research"
      description="How the Research workspace helps while you draft a paper."
      note="Whatever you pick, every section starts on Coach. Draft has to be turned on one section at a time, and Thales never writes a whole paper."
    >
      {/* A ladder, strictest first: each option allows everything the one
          before it does. The description walks the rungs because the
          labels alone were misread once (the D4 amendment,
          docs/research/roadmap.md §11). Which modes each value permits is
          src/features/research/domain/assist-mode.ts. */}
      <SettingsRow
        label="AI writing help"
        description="The most the AI may write for your paper. Coach asks questions and points out gaps, and writes nothing into your paper. Structure adds topic sentences and paragraph plans. Draft adds full paragraphs, marked as AI-written and switched on one section at a time. Critique is available at every level."
        control={
          <PreferenceSegmented
            field="researchDraftMode"
            label="AI writing help"
            value={researchDraftMode}
            options={RESEARCH_DRAFT_MODE_OPTIONS}
          />
        }
      />
    </SettingsSection>
  );
}
