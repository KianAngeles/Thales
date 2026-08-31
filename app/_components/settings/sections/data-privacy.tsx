import { DataPrivacyRows } from "@/app/_components/settings/data-privacy-rows";
import {
  SettingsRow,
  SettingsSection,
} from "@/app/_components/settings/settings-primitives";
import { buttonVariants } from "@/app/_components/ui/button";

// Export stays server-rendered: it is a link to a route handler, and a plain
// anchor is the only thing that lets the browser save the response rather than
// hand it to JavaScript. The three destructive rows are a client component
// because each one is a dialog with typed confirmation.
export function DataPrivacySection({
  accountDeletionEnabled,
}: {
  accountDeletionEnabled: boolean;
}) {
  return (
    <SettingsSection
      title="Data & privacy"
      description="Your documents and everything generated from them are private to this account. Everything below happens immediately and cannot be undone."
    >
      <SettingsRow
        label="Export everything"
        description="Documents, summaries, decks, quizzes, attempts, and chat history as JSON. Uploaded PDFs are not included; their extracted text is."
        control={
          // An anchor, not a Button with an onClick. `Content-Disposition` on
          // the response is what saves the file, and a fetch would have to
          // rebuild the download by hand to get back where a link already is.
          <a
            href="/api/export"
            className={buttonVariants({ variant: "secondary", size: "sm" })}
          >
            Export
          </a>
        }
      />

      <DataPrivacyRows accountDeletionEnabled={accountDeletionEnabled} />
    </SettingsSection>
  );
}
