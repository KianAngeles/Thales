import {
  SettingsRow,
  SettingsSection,
  SettingsValue,
} from "@/src/features/settings/ui/settings-primitives";
import { googleAiLine, scannedPdfLine } from "@/src/features/usage/domain/gemini-day";
import { DEFAULT_ALLOWANCE_CREDITS, PREVIOUS_ALLOWANCE_CREDITS } from "@/src/features/usage/domain/limits";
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
      description: "Your daily allowance has been raised above the standard one.",
    };
  }

  // Opened before the allowance went up, or raised by hand back then. Either
  // way the next day opens with the standard allowance.
  if (allowanceCredits >= PREVIOUS_ALLOWANCE_CREDITS && allowanceCredits < DEFAULT_ALLOWANCE_CREDITS) {
    return {
      label: "Free",
      description: `The standard allowance is now ${DEFAULT_ALLOWANCE_CREDITS.toLocaleString()} credits. You'll have it when your next day starts.`,
    };
  }

  if (allowanceCredits < DEFAULT_ALLOWANCE_CREDITS) {
    return {
      label: "Limited",
      description: "Your daily allowance is set below the standard one.",
    };
  }

  return {
    label: "Free",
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
      id="plan"
      title="Plan & limits"
      description="Everyone has the same allowance and there is nothing to buy."
    >
      <SettingsRow
        label="Current plan"
        description={plan.description}
        control={<SettingsValue>{plan.label}</SettingsValue>}
      />

      <SettingsRow
        label="Daily credits"
        description="Spent by every generated summary, deck, quiz, and chat turn. Usage shows where they went."
        control={
          <SettingsValue mono>
            {usage.usedCredits.toLocaleString()} of{" "}
            {usage.allowanceCredits.toLocaleString()}
          </SettingsValue>
        }
      />

      <SettingsRow
        label="Credits start again"
        description="At the start of the next day in your time zone."
        control={
          <SettingsValue>{formatReset(usage.resetsAt, timeZone)}</SettingsValue>
        }
      />

      {/* A limit on one provider rather than on the app, so the usage bar
          leaves it out. */}
      {usage.googleAi ? (
        <>
          <SettingsRow
            label="Daily Google AI requests"
            description={`${googleAiLine(usage.googleAi)} Counted in requests, not credits. When they run out, anything with readable text can use another AI. ${scannedPdfLine(usage.googleAi)}`}
            control={
              <SettingsValue mono>
                {usage.googleAi.used.toLocaleString()} of{" "}
                {usage.googleAi.share.toLocaleString()}
              </SettingsValue>
            }
          />

          <SettingsRow
            label="Google AI starts again"
            description="At midnight in California, when Google's day starts."
            control={
              <SettingsValue>{formatReset(usage.googleAi.opensAt, timeZone)}</SettingsValue>
            }
          />
        </>
      ) : null}
    </SettingsSection>
  );
}
