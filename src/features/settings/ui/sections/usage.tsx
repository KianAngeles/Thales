import { UsagePanel } from "@/src/features/usage/ui/usage-panel";
import { SettingsSection } from "@/src/features/settings/ui/settings-primitives";
import type { UsageSnapshot } from "@/src/features/usage/domain/types";
import type { WeeklyUsage } from "@/src/features/usage/domain/weekly-usage";

// UsagePanel is a figure, a bar and a breakdown rather than rows, and is its
// own card, so the section draws no second card around it.
export function UsageSection({
  usage,
  timeZone,
  weekly,
  nextProvider,
}: {
  usage: UsageSnapshot;
  timeZone: string;
  weekly: WeeklyUsage;
  nextProvider: string | null;
}) {
  return (
    <SettingsSection
      id="usage"
      title="Usage"
      description="Every summary, deck, quiz and chat reply draws on one daily allowance."
      bare
    >
      <UsagePanel usage={usage} timeZone={timeZone} weekly={weekly} nextProvider={nextProvider} />
    </SettingsSection>
  );
}
