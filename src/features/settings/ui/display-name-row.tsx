"use client";

import { useState, useTransition } from "react";
import { updateDisplayNameAction } from "@/src/features/settings/actions/account";
import {
  DISPLAY_NAME_MAX_LENGTH,
  normalizeDisplayName,
} from "@/src/features/settings/domain/display-name";
import { SettingsRow } from "@/src/features/settings/ui/settings-primitives";
import { Input } from "@/src/ui/input";
import { useToast } from "@/src/ui/toast-context";

// The one settings control that cannot save as it changes.
//
// Every other live row writes on the change event, which is right for a toggle
// or a select and impossible for free text — a write per keystroke would be a
// write per keystroke. So this one commits on blur and on Enter, and Escape
// abandons the edit. That is the standard behaviour for an inline field, and
// it is the only reason this row needs local state at all.

export function DisplayNameRow({
  displayName,
  email,
}: {
  displayName: string | null;
  email: string;
}) {
  const { show } = useToast();
  const [pending, startTransition] = useTransition();
  // What the server has, and what the field currently reads. They differ only
  // while the user is typing.
  const [saved, setSaved] = useState(displayName ?? "");
  const [value, setValue] = useState(displayName ?? "");

  function save() {
    const next = normalizeDisplayName(value) ?? "";

    // Snap the field to the stored form even when nothing changed, so trailing
    // whitespace does not sit there looking like unsaved work.
    if (next === saved) {
      setValue(next);
      return;
    }

    startTransition(async () => {
      const result = await updateDisplayNameAction(value);

      if (result.message) {
        show({ tone: "error", message: result.message });
        setValue(saved);
        return;
      }

      const stored = result.displayName ?? "";

      setSaved(stored);
      setValue(stored);

      // Unlike a toggle, which confirms itself by moving, a field that saves on
      // blur gives no sign it did anything — the cursor just leaves.
      show({
        tone: "success",
        message: stored
          ? `Thales will call you ${stored}.`
          : "Back to your email address.",
      });
    });
  }

  return (
    <SettingsRow
      label="Display name"
      description="What Thales calls you — in the sidebar, and when the Study Partner is talking to you. Leave it empty to go back to your email address."
      control={
        <Input
          aria-label="Display name"
          value={value}
          maxLength={DISPLAY_NAME_MAX_LENGTH}
          disabled={pending}
          placeholder={email}
          className="h-[30px] w-48 text-meta"
          onChange={(event) => setValue(event.target.value)}
          onBlur={save}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              // Saving through blur rather than directly keeps one commit path,
              // so Enter and clicking away cannot drift apart.
              event.currentTarget.blur();
              return;
            }

            if (event.key === "Escape") {
              setValue(saved);
              event.currentTarget.blur();
            }
          }}
        />
      }
    />
  );
}
