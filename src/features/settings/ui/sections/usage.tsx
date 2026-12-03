import { UsagePanel } from "@/src/features/usage/ui/usage-panel";
import { SettingsSection } from "@/src/features/settings/ui/settings-primitives";
import type { UsageSnapshot } from "@/src/features/usage/domain/types";

// The only section that is entirely real. UsagePanel is a figure, a bar and a
// table rather than rows, so it sits under the section heading on its own.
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
      description="Every generated summary, deck, quiz and chat reply draws on one daily allowance."
    >
      <UsagePanel usage={usage} timeZone={timeZone} />
    </SettingsSection>
  );
}
