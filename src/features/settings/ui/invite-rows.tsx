"use client";

import { unstable_rethrow } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { inviteStudentsAction, removeInviteAction } from "@/src/features/settings/actions/invites";
import type { InviteResult } from "@/src/features/settings/domain/invites";
import { SettingsRow } from "@/src/features/settings/ui/settings-primitives";
import { Button } from "@/src/ui/button";
import { Dialog } from "@/src/ui/dialog";
import { Textarea } from "@/src/ui/textarea";
import { useToast } from "@/src/ui/toast-context";

/** How many unreadable entries the message names. All of them stay in the box. */
const MAX_NAMED = 5;

/** The look of a disabled button, for ones that keep the focus while they work. */
const busyLook = "aria-disabled:cursor-not-allowed aria-disabled:opacity-50";

function describeResult({ added, alreadyInvited, invalid, message }: InviteResult) {
  if (message) return message;

  const parts: string[] = [];
  if (added > 0) parts.push(`${added} invited.`);
  if (alreadyInvited > 0) parts.push(`${alreadyInvited} already on the list.`);
  if (invalid.length > 0) {
    const more = invalid.length - MAX_NAMED;
    const named = invalid.slice(0, MAX_NAMED).join(", ") + (more > 0 ? ` and ${more} more` : "");
    parts.push(`Not an email: ${named}. Fix what's left in the box and try again.`);
  }
  return parts.join(" ") || "No new emails to invite.";
}

export function InviteRows({ invites }: { invites: Array<{ email: string; joined: boolean }> }) {
  const joined = invites.filter((invite) => invite.joined).length;
  const [removing, setRemoving] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const { show } = useToast();
  const countRef = useRef<HTMLParagraphElement>(null);
  const focusCount = useRef(false);

  // The row that had focus goes away. This runs after the dialog has handed
  // focus back to that row's button.
  useEffect(() => {
    if (removing === null && focusCount.current) {
      focusCount.current = false;
      countRef.current?.focus();
    }
  }, [removing]);

  function remove(email: string) {
    if (pending) return;

    startTransition(async () => {
      let result: { message?: string };

      try {
        result = await removeInviteAction(email);
      } catch (error) {
        unstable_rethrow(error);
        // It may have been removed before the connection went.
        result = { message: "The connection was lost, so we can't tell if the invite was removed. Please try again." };
      }

      if (result.message) {
        show({ tone: "error", message: result.message });
        return;
      }

      focusCount.current = true;
      setRemoving(null);
      show({ tone: "success", message: "Invite removed." });
    });
  }

  function close() {
    if (!pending) setRemoving(null);
  }

  return (
    <>
      <InviteForm />

      <p
        ref={countRef}
        tabIndex={-1}
        className="border-t border-border px-4 py-3 text-ui text-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      >
        {`${invites.length} invited · ${joined} joined`}
      </p>

      {invites.length > 0 ? (
        <ul>
          {invites.map((invite) => (
            <li key={invite.email} className="border-t border-border">
              <SettingsRow
                label={invite.email}
                description={invite.joined ? "Joined" : "Not yet"}
                control={
                  <Button
                    variant="danger"
                    size="sm"
                    aria-label={`Remove ${invite.email}`}
                    onClick={() => setRemoving(invite.email)}
                  >
                    Remove
                  </Button>
                }
              />
            </li>
          ))}
        </ul>
      ) : null}

      <Dialog
        open={removing !== null}
        onClose={close}
        title={`Remove ${removing}?`}
        description="They'll lose access straight away. Their work is kept, and inviting them again brings it back."
      >
        <div className="flex flex-wrap gap-3">
          {/* Not `disabled` while it works: that would drop the focus. */}
          <Button variant="danger" className={busyLook} aria-disabled={pending} onClick={() => removing && remove(removing)}>
            {pending ? "Removing…" : "Remove"}
          </Button>
          <Button variant="secondary" className={busyLook} aria-disabled={pending} onClick={close}>
            Cancel
          </Button>
        </div>
      </Dialog>
    </>
  );
}

function InviteForm() {
  const id = useId();
  const [text, setText] = useState("");
  const [result, setResult] = useState<InviteResult | null>(null);
  const [pending, startTransition] = useTransition();
  const unread = Boolean(result?.invalid.length);

  function send() {
    if (pending || !text.trim()) return;

    startTransition(async () => {
      let next: InviteResult;

      try {
        next = await inviteStudentsAction(text);
      } catch (error) {
        unstable_rethrow(error);
        // They may have been saved before the connection went. Sending them again is harmless.
        next = {
          added: 0,
          alreadyInvited: 0,
          invalid: [],
          message: "The connection was lost, so we can't tell if they were invited. Please try again.",
        };
      }

      setResult(next);
      // Only what couldn't be read stays, unless nothing was added at all.
      if (!next.message) setText(next.invalid.join("\n"));
    });
  }

  return (
    <div className="flex flex-col items-start gap-2.5 px-4 py-3.5">
      <label htmlFor={id} className="text-ui font-medium text-foreground">
        Emails, one per line
      </label>
      <Textarea
        id={id}
        value={text}
        readOnly={pending}
        aria-describedby={`${id}-result`}
        aria-invalid={unread ? true : undefined}
        autoCapitalize="none"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        className="min-h-24!"
        onChange={(event) => {
          setText(event.target.value);
          setResult(null);
        }}
      />
      {/* Not `disabled` while it works: that would drop the focus. */}
      <Button size="sm" className={busyLook} aria-disabled={pending} onClick={send}>
        {pending ? "Inviting…" : "Invite"}
      </Button>
      <p id={`${id}-result`} role="status" className={`max-w-full break-words text-ui ${unread || result?.message ? "text-warning" : "text-muted"}`}>
        {result ? describeResult(result) : null}
      </p>
    </div>
  );
}
