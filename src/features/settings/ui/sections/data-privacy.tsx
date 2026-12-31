import { formatStorageUsed } from "@/src/features/documents/domain/storage-space";
import { legalLinkClassName, LegalLinks } from "@/src/features/legal/ui/legal-links";
import { DataPrivacyRows } from "@/src/features/settings/ui/data-privacy-rows";
import {
  SettingsRow,
  SettingsSection,
  SettingsValue,
} from "@/src/features/settings/ui/settings-primitives";
import { ReportProblemLink } from "@/src/features/support/ui/report-problem-link";
import { buttonVariants } from "@/src/ui/button";

// Export stays server-rendered: it is a link to a route handler, and a plain
// anchor is the only thing that lets the browser save the response rather than
// hand it to JavaScript. The three destructive rows are a client component
// because each one is a dialog with typed confirmation.
export function DataPrivacySection({
  accountDeletionEnabled,
  needsNewInvite,
  storageUsedBytes,
}: {
  accountDeletionEnabled: boolean;
  /** Someone who deletes their account can't come back without a new invite. */
  needsNewInvite: boolean;
  /** Null when it could not be read, which leaves the row out. */
  storageUsedBytes: number | null;
}) {
  return (
    <SettingsSection
      id="data"
      title="Data & privacy"
      description={
        <>
          {"Other students can't see your documents. The AI services receive what they need to answer, and Google may read it. If you flag a chat reply, that reply, your question and your note are kept so Thales can learn from mistakes; they're deleted with the chat or your account. Deleting can't be undone."}
          <span className="mt-1 block">
            <LegalLinks />
          </span>
        </>
      }
    >
      {storageUsedBytes === null ? null : (
        <SettingsRow
          label="Storage"
          description="Saved PDFs and uploads in progress. Delete a PDF to free up space."
          control={<SettingsValue mono>{formatStorageUsed(storageUsedBytes)}</SettingsValue>}
        />
      )}

      <SettingsRow
        label="Export everything"
        description="Documents, summaries, decks, quizzes, attempts, and chat history as JSON. Uploaded PDFs are not included; their extracted text is."
        control={
          // An anchor, not a Button with an onClick. `Content-Disposition` on
          // the response is what saves the file, and a fetch would have to
          // rebuild the download by hand to get back where a link already is.
          // The lint rule mistakes it for a page because of the catch-all
          // 404 route; it is an API route that answers with a file.
          // eslint-disable-next-line @next/next/no-html-link-for-pages
          <a
            href="/api/export"
            className={buttonVariants({ variant: "secondary", size: "sm" })}
          >
            Export
          </a>
        }
      />

      <div className="row-density border-t border-border px-4 text-ui [&_small]:text-meta [&_small]:text-faint">
        <ReportProblemLink
          showAddress
          className={`${legalLinkClassName} inline-flex rounded-row focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}
        />
      </div>

      <DataPrivacyRows accountDeletionEnabled={accountDeletionEnabled} needsNewInvite={needsNewInvite} />
    </SettingsSection>
  );
}
