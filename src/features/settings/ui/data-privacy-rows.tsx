"use client";

import { useId, useState, useTransition, type ReactNode } from "react";
import {
  clearChatHistoryAction,
  deleteAccountAction,
  deleteStudyDataAction,
} from "@/src/features/settings/actions/data-privacy";
import {
  CLEAR_CHATS_PHRASE,
  DELETE_ACCOUNT_PHRASE,
  DELETE_DATA_PHRASE,
  describeStudyDataDeletion,
  phraseMatches,
  type DestructiveResult,
} from "@/src/features/settings/domain/data-privacy";
import { SettingsRow } from "@/src/features/settings/ui/settings-primitives";
import { Button } from "@/src/ui/button";
import { Dialog } from "@/src/ui/dialog";
import { Input } from "@/src/ui/input";
import { useToast } from "@/src/ui/toast-context";

// The three rows that destroy something.
//
// `ResetSchedulingRow` set the precedent — a dialog, an explicit button, and a
// count of what is about to go — and these go one step further and make the
// user type the phrase. Reset scheduling loses a schedule; these lose the
// material itself, and a misplaced click on the wrong side of a modal should
// not be enough.

/** Without a service role key the account can't be closed, and both places say so. */
const DELETION_UNAVAILABLE =
  "Unavailable in this environment: closing an account needs a Supabase service role key, which is not configured here.";

function DestructiveRow({
  label,
  description,
  buttonLabel,
  dialogTitle,
  dialogDescription,
  confirmPhrase,
  disabled = false,
  action,
  onDone,
  opener,
}: {
  label: string;
  description: string;
  buttonLabel: string;
  dialogTitle: string;
  dialogDescription: string;
  confirmPhrase: string;
  disabled?: boolean;
  action: (confirmation: string) => Promise<DestructiveResult>;
  /** What to say, or where to go, once it has actually happened. */
  onDone: (result: DestructiveResult) => void;
  /** Drawn in place of the Settings row, for a page that isn't Settings. */
  opener?: (open: () => void) => ReactNode;
}) {
  const { show } = useToast();
  const inputId = useId();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | undefined>(undefined);
  const [pending, startTransition] = useTransition();

  // Literally the function the server compares with, so the button can never
  // enable on something the action will then reject.
  const matches = phraseMatches(typed, confirmPhrase);

  function close() {
    setOpen(false);
    // The dialog unmounts, but this state does not, so a second visit would
    // otherwise open onto the last attempt's half-typed phrase.
    setTyped("");
    setError(undefined);
  }

  function confirm() {
    startTransition(async () => {
      const result = await action(typed);

      if (!result.ok) {
        setError(result.message ?? "That did not work. Try again in a moment.");
        return;
      }

      // Warned about rather than hidden: the rows are gone either way, and a
      // silent success would leave the user believing a file was removed that
      // is still sitting in storage.
      if (result.storageWarningCount) {
        show({
          tone: "warning",
          message: `${result.storageWarningCount} uploaded ${
            result.storageWarningCount === 1 ? "file" : "files"
          } could not be removed from storage. Everything else is gone.`,
        });
      }

      close();
      onDone(result);
    });
  }

  return (
    <>
      {opener ? (
        opener(() => setOpen(true))
      ) : (
        <SettingsRow
          label={label}
          description={description}
          // Amber only while the action can actually run; an unavailable one
          // reads as unavailable, not as a warning.
          tone={disabled ? "default" : "danger"}
          control={
            <Button
              variant="danger"
              size="sm"
              disabled={disabled}
              onClick={() => setOpen(true)}
            >
              {buttonLabel}
            </Button>
          }
        />
      )}

      <Dialog
        open={open}
        onClose={close}
        title={dialogTitle}
        description={dialogDescription}
      >
        <div className="space-y-4">
          <div>
            <label
              htmlFor={inputId}
              className="mb-1.5 block text-ui font-semibold text-foreground"
            >
              Type <span className="font-mono">{confirmPhrase}</span> to confirm
            </label>
            <Input
              id={inputId}
              value={typed}
              autoComplete="off"
              // A password manager offering to fill a confirmation box is
              // noise, and autocapitalise on a phone would fight the phrase.
              autoCapitalize="none"
              spellCheck={false}
              onChange={(event) => {
                setTyped(event.target.value);
                setError(undefined);
              }}
            />
          </div>

          {error ? <p className="text-ui text-warning">{error}</p> : null}

          <div className="flex flex-wrap gap-3 pt-1">
            <Button
              variant="danger"
              disabled={pending || !matches}
              onClick={confirm}
            >
              {pending ? "Working…" : buttonLabel}
            </Button>
            <Button variant="secondary" disabled={pending} onClick={close}>
              Cancel
            </Button>
          </div>
        </div>
      </Dialog>
    </>
  );
}

export function DataPrivacyRows({
  accountDeletionEnabled,
  needsNewInvite,
}: {
  /**
   * False when no service role key is configured. The row is disabled rather
   * than hidden: a Data & privacy section with no way to close an account
   * would look like a policy, and this is a deployment gap.
   */
  accountDeletionEnabled: boolean;
  /** Adds to the account dialog that coming back takes a new invite. */
  needsNewInvite?: boolean;
}) {
  const { show } = useToast();

  return (
    <>
      <DestructiveRow
        label="Clear chat history"
        description="Removes every Study Partner conversation. Documents and saved outputs are kept."
        buttonLabel="Clear chats"
        dialogTitle="Clear chat history?"
        dialogDescription="Every conversation and message is deleted, including the ones attached to a document. Your documents, summaries, decks, and quizzes are untouched. This cannot be undone."
        confirmPhrase={CLEAR_CHATS_PHRASE}
        action={clearChatHistoryAction}
        onDone={(result) =>
          show({
            tone: "success",
            message:
              result.deletedCount === 0
                ? "There were no conversations to clear."
                : `${result.deletedCount} ${
                    result.deletedCount === 1 ? "conversation" : "conversations"
                  } deleted.`,
          })
        }
      />

      <DestructiveRow
        label="Delete study data"
        description="Removes documents, collections, summaries, decks, quizzes, research projects, and progress. Your account stays."
        buttonLabel="Delete data"
        dialogTitle="Delete all study data?"
        dialogDescription="Every document and uploaded PDF goes, along with the summaries, decks, quizzes, attempts, and progress history built from them — and the conversations attached to those documents, which cannot be resumed without them. Your research projects go too, archived ones included. Your account, settings, and general chats stay. This cannot be undone. Export first if you want a copy."
        confirmPhrase={DELETE_DATA_PHRASE}
        action={deleteStudyDataAction}
        onDone={(result) =>
          show({
            tone: "success",
            message: describeStudyDataDeletion(result),
          })
        }
      />

      <DeleteAccountRow accountDeletionEnabled={accountDeletionEnabled} needsNewInvite={needsNewInvite} />
    </>
  );
}

function DeleteAccountRow({
  accountDeletionEnabled,
  needsNewInvite,
  opener,
}: {
  accountDeletionEnabled: boolean;
  needsNewInvite?: boolean;
  opener?: (open: () => void) => ReactNode;
}) {
  return (
    <DestructiveRow
      label="Delete account"
      description={
        accountDeletionEnabled
          ? "Removes the account and everything attached to it. Cannot be undone."
          : DELETION_UNAVAILABLE
      }
      buttonLabel="Delete account"
      dialogTitle="Delete your account?"
      dialogDescription={
        "Your documents, decks, quizzes, chats, progress, settings, and the sign-in itself are all deleted. Nothing is recoverable and support cannot restore it. Export first if you want a copy. This cannot be undone." +
        (needsNewInvite ? " You'll need a new invite to come back." : "")
      }
      confirmPhrase={DELETE_ACCOUNT_PHRASE}
      disabled={!accountDeletionEnabled}
      action={deleteAccountAction}
      opener={opener}
      onDone={() => {
        // A full document load, not a router push. The account behind every
        // cached server component and every client cache is gone, and only a
        // fresh page has none of it left.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- deleting the account intentionally discards the entire client/router cache
        window.location.href = "/login?notice=account-deleted";
      }}
    />
  );
}

/** The same deletion as a plain button, for the step before using Thales. */
export function DeleteMyAccount({
  accountDeletionEnabled,
  needsNewInvite,
}: {
  accountDeletionEnabled: boolean;
  needsNewInvite?: boolean;
}) {
  const reasonId = useId();

  return (
    <DeleteAccountRow
      accountDeletionEnabled={accountDeletionEnabled}
      needsNewInvite={needsNewInvite}
      opener={(open) => (
        <>
          <Button
            variant="ghost"
            size="sm"
            disabled={!accountDeletionEnabled}
            aria-describedby={accountDeletionEnabled ? undefined : reasonId}
            onClick={open}
          >
            Delete my account
          </Button>
          {accountDeletionEnabled ? null : (
            <p id={reasonId} className="w-full px-3 text-meta text-faint">
              {DELETION_UNAVAILABLE}
            </p>
          )}
        </>
      )}
    />
  );
}
