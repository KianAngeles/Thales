import { UsagePanel } from "@/src/features/usage/ui/usage-panel";
import { SettingsSection } from "@/src/features/settings/ui/settings-primitives";
import type { UsageSnapshot } from "@/src/features/usage/domain/types";

// The only section that is entirely real. UsagePanel brings its own card, so
// it sits under the section heading rather than inside a row.
export function UsageSection({
  usage,
  timeZone,
}: {
  usage: UsageSnapshot;
  timeZone: string;
}) {
  return (
    <SettingsSection
      title="Usage"
      description="Every generated summary, deck, quiz, and chat turn draws on one daily allowance."
    >
      <UsagePanel usage={usage} timeZone={timeZone} />
    </SettingsSection>
  );
}
