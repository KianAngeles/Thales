import { Button } from "@/app/_components/ui/button";
import {
  SettingsRow,
  SettingsSection,
} from "@/app/_components/settings/settings-primitives";

// Each of these is well defined already — every study artifact cascades from
// User — which is what makes them worth showing before they are wired up.
export function DataPrivacySection() {
  return (
    <SettingsSection
      title="Data & privacy"
      description="Your documents and everything generated from them are private to this account. None of these actions work yet."
      comingSoon
    >
      <SettingsRow
        label="Export everything"
        description="Documents, summaries, decks, quizzes, attempts, and chat history as JSON."
        control={
          <Button variant="secondary" size="sm" disabled>
            Export
          </Button>
        }
      />

      <SettingsRow
        label="Clear chat history"
        description="Removes every Study Partner conversation. Documents and saved outputs are kept."
        control={
          <Button variant="danger" size="sm" disabled>
            Clear chats
          </Button>
        }
      />

      <SettingsRow
        label="Delete study data"
        description="Removes documents, summaries, decks, quizzes, and progress. The account stays."
        control={
          <Button variant="danger" size="sm" disabled>
            Delete data
          </Button>
        }
      />

      <SettingsRow
        label="Delete account"
        description="Removes the account and everything attached to it. Cannot be undone."
        control={
          <Button variant="danger" size="sm" disabled>
            Delete account
          </Button>
        }
      />
    </SettingsSection>
  );
}
