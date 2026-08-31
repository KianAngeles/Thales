import { Badge } from "@/src/ui/badge";
import {
  SettingsRow,
  SettingsSection,
  SettingsValue,
} from "@/src/features/settings/ui/settings-primitives";
import { DEFAULT_ALLOWANCE_CREDITS } from "@/src/features/usage/domain/limits";
import type { UsageSnapshot } from "@/src/features/usage/domain/types";

// There is no plan to choose and nothing to buy, so this section reports the
// limits the app is actually enforcing instead of offering an upgrade it
// cannot sell. Every row reads off the live UsagePeriod.

/**
 * Read off the stored allowance rather than naming a tier, because there is
 * no tier: raising a ceiling is a hand edit on the user's period row, and a
 * hardcoded `Free` went on saying otherwise no matter what the row held.
 */
function describeAllowance(allowanceCredits: number) {
  if (allowanceCredits > DEFAULT_ALLOWANCE_CREDITS) {
    return {
      label: "Extended",
      tone: "success" as const,
      description: "Your daily allowance has been raised above the standard one.",
    };
  }

  if (allowanceCredits < DEFAULT_ALLOWANCE_CREDITS) {
    return {
      label: "Limited",
      tone: "warning" as const,
      description: "Your daily allowance is set below the standard one.",
    };
  }

  return {
    label: "Free",
    tone: "primary" as const,
    description: "The standard allowance, and the only one there is.",
  };
}

/**
 * A clock time rather than a countdown, for the reason the account menu gives:
 * settings can sit open, and a number that silently goes stale reads worse
 * than a time.
 *
 * The zone is passed in rather than left to the runtime. This renders on the
 * server, where `undefined` means the server's zone — which is how the usage
 * panel's own reset time can disagree with the day it belongs to.
 */
function formatReset(resetsAt: string, timeZone: string) {
  const resets = new Date(resetsAt);

  if (Number.isNaN(resets.getTime())) {
    return "Midnight";
  }

  return new Intl.DateTimeFormat(undefined, {
    timeZone,
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(resets);
}

export function PlanSection({
  usage,
  timeZone,
}: {
  usage: UsageSnapshot;
  timeZone: string;
}) {
  const plan = describeAllowance(usage.allowanceCredits);

  return (
    <SettingsSection
      title="Plan & limits"
      description="Everyone is on the same allowance and there is nothing to buy. What is here is what the app enforces."
    >
      <SettingsRow
        label="Current plan"
        description={plan.description}
        control={<Badge tone={plan.tone}>{plan.label}</Badge>}
      />

      <SettingsRow
        label="Daily credits"
        description="Spent by every generated summary, deck, quiz, and chat turn. Usage shows where they went."
        control={
          <SettingsValue>
            {usage.usedCredits.toLocaleString()} of{" "}
            {usage.allowanceCredits.toLocaleString()}
          </SettingsValue>
        }
      />

      {/* The second dial, and the one nothing else names. The bar reports
          whichever of the two is worse, so this cap is what a meter reading
          100% on a barely-touched credit balance is measuring. */}
      <SettingsRow
        label="Daily Gemini requests"
        description="Counted in requests, not credits. Gemini is the only model that can read an uploaded PDF, and its free tier is capped per day, so this can run out while credits remain."
        control={
          <SettingsValue>
            {usage.geminiRequests.toLocaleString()} of{" "}
            {usage.geminiRequestAllowance.toLocaleString()}
          </SettingsValue>
        }
      />

      <SettingsRow
        label="Resets"
        description="Both limits start again at the top of the next day in your time zone."
        control={
          <SettingsValue>{formatReset(usage.resetsAt, timeZone)}</SettingsValue>
        }
      />
    </SettingsSection>
  );
}
