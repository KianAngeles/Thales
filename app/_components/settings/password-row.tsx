"use client";

import { useState, useTransition } from "react";
import {
  changePasswordAction,
  type PasswordFormState,
} from "@/app/_actions/account";
import { SettingsRow } from "@/app/_components/settings/settings-primitives";
import { Button } from "@/app/_components/ui/button";
import { Dialog } from "@/app/_components/ui/dialog";
import { Input } from "@/app/_components/ui/input";
import { useToast } from "@/app/_components/ui/toast-context";

// Asks for the current password before the new one, which Supabase itself does
// not require — see the note on `changePasswordAction` for why that matters.
// The extra field is the whole point of the dialog, not friction to trim.

function FieldError({ children }: { children?: string }) {
  if (!children) {
    return null;
  }

  return <p className="mt-1.5 text-sm text-error">{children}</p>;
}

export function PasswordRow() {
  const { show } = useToast();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [state, setState] = useState<PasswordFormState>({});
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");

  function close() {
    setOpen(false);
    // The dialog unmounts on close, but the state lives out here, so a second
    // visit would otherwise open onto the last attempt's typing and errors.
    setState({});
    setCurrentPassword("");
    setNewPassword("");
  }

  function submit() {
    startTransition(async () => {
      const result = await changePasswordAction(currentPassword, newPassword);

      if (!result.ok) {
        setState(result);
        return;
      }

      close();
      show({ tone: "success", message: "Password changed." });
    });
  }

  return (
    <>
      <SettingsRow
        label="Password"
        description="Change the password you sign in with. You will need your current one."
        control={
          <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
            Change password
          </Button>
        }
      />

      <Dialog
        open={open}
        onClose={close}
        title="Change password"
        description="Your current password confirms it is you, so that an unlocked screen is not enough to take the account."
      >
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <div>
            <label
              htmlFor="current-password"
              className="mb-1.5 block text-sm font-semibold text-foreground"
            >
              Current password
            </label>
            <Input
              id="current-password"
              type="password"
              autoComplete="current-password"
              value={currentPassword}
              disabled={pending}
              onChange={(event) => setCurrentPassword(event.target.value)}
            />
            <FieldError>{state.fieldErrors?.currentPassword}</FieldError>
          </div>

          <div>
            <label
              htmlFor="new-password"
              className="mb-1.5 block text-sm font-semibold text-foreground"
            >
              New password
            </label>
            <Input
              id="new-password"
              type="password"
              autoComplete="new-password"
              value={newPassword}
              disabled={pending}
              onChange={(event) => setNewPassword(event.target.value)}
            />
            <FieldError>{state.fieldErrors?.newPassword}</FieldError>
          </div>

          {state.message ? (
            <p className="text-sm text-error">{state.message}</p>
          ) : null}

          <div className="flex flex-wrap gap-3 pt-1">
            <Button type="submit" disabled={pending}>
              {pending ? "Changing…" : "Change password"}
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={pending}
              onClick={close}
            >
              Cancel
            </Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}
