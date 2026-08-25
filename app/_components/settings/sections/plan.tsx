import { Badge } from "@/app/_components/ui/badge";
import { Button } from "@/app/_components/ui/button";
import {
  SettingsRow,
  SettingsSection,
  SettingsValue,
} from "@/app/_components/settings/settings-primitives";

export function PlanSection({ allowanceCredits }: { allowanceCredits: number }) {
  return (
    <SettingsSection
      title="Plan & limits"
      description="Everyone is on the same allowance for now. There is no billing behind these controls."
      comingSoon
    >
      <SettingsRow
        label="Current plan"
        control={<Badge tone="primary">Free</Badge>}
      />

      {/* Real: the allowance is already stored per user and per day, and can
          be raised by hand — which is exactly what a plan would automate. */}
      <SettingsRow
        label="Daily allowance"
        description="Resets at midnight in your local time zone."
        control={
          <SettingsValue>
            {allowanceCredits.toLocaleString()} credits
          </SettingsValue>
        }
      />

      <SettingsRow
        label="Upgrade"
        description="A larger allowance and longer documents."
        control={
          <Button size="sm" disabled>
            See plans
          </Button>
        }
      />

      <SettingsRow
        label="Billing history"
        description="Invoices and receipts."
        control={
          <Button variant="secondary" size="sm" disabled>
            View invoices
          </Button>
        }
      />
    </SettingsSection>
  );
}
