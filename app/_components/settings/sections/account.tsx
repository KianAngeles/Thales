import { Badge } from "@/app/_components/ui/badge";
import { DisplayNameRow } from "@/app/_components/settings/display-name-row";
import { GoogleConnectionRow } from "@/app/_components/settings/google-connection-row";
import { PasswordRow } from "@/app/_components/settings/password-row";
import {
  SettingsRow,
  SettingsSection,
  SettingsValue,
} from "@/app/_components/settings/settings-primitives";

export function AccountSection({
  email,
  displayName,
  providerLabel,
  hasPassword,
  googleEmail,
  identityCount,
  googleEnabled,
}: {
  email: string;
  displayName: string | null;
  providerLabel: string;
  /** Whether an email-and-password identity exists to change a password on. */
  hasPassword: boolean;
  googleEmail: string | null;
  identityCount: number;
  googleEnabled: boolean;
}) {
  return (
    <SettingsSection
      title="Account"
      description="Who you are signed in as and how you got here."
    >
      <SettingsRow
        label="Email"
        description="Identifies everything you own — documents, decks, quizzes, and chats."
        control={<SettingsValue>{email}</SettingsValue>}
      />

      <SettingsRow
        label="Auth method"
        control={<SettingsValue>{providerLabel}</SettingsValue>}
      />

      <SettingsRow
        label="Onboarding"
        control={<Badge tone="success">Complete</Badge>}
      />

      <DisplayNameRow displayName={displayName} email={email} />

      <GoogleConnectionRow
        googleEmail={googleEmail}
        identityCount={identityCount}
        enabled={googleEnabled}
      />

      {/* A Google-only account has no password to change, and a disabled
          button would only invite the question. The Phase 5 and 6 precedent:
          say the true thing instead of showing a dead control. */}
      {hasPassword ? (
        <PasswordRow />
      ) : (
        <SettingsRow
          label="Password"
          description="You sign in with Google, so this account has no password to change."
          control={<SettingsValue>Not set</SettingsValue>}
        />
      )}
    </SettingsSection>
  );
}
