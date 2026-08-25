import { Badge } from "@/app/_components/ui/badge";
import { Button } from "@/app/_components/ui/button";
import { Input } from "@/app/_components/ui/input";
import {
  SettingsRow,
  SettingsSection,
  SettingsValue,
} from "@/app/_components/settings/settings-primitives";

export function AccountSection({
  email,
  providerLabel,
}: {
  email: string;
  providerLabel: string;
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

      <SettingsRow
        label="Display name"
        description="Shown instead of your email address. Not yet stored."
        control={
          <Input
            aria-label="Display name"
            placeholder="Not set"
            disabled
            className="h-11 w-56 opacity-55"
          />
        }
      />

      <SettingsRow
        label="Connected accounts"
        description="Sign in with Google alongside your email and password."
        control={
          <Button variant="secondary" size="sm" disabled>
            Connect Google
          </Button>
        }
      />

      <SettingsRow
        label="Password"
        description="Send a reset link to the address above."
        control={
          <Button variant="secondary" size="sm" disabled>
            Change password
          </Button>
        }
      />
    </SettingsSection>
  );
}
