"use client";

import { useOptimistic, useTransition } from "react";
import {
  segmentedGroupClasses,
  segmentedOptionClasses,
  selectClasses,
  toggleKnobClasses,
  toggleTrackClasses,
} from "@/app/_components/settings/settings-control-styles";
import { useToast } from "@/app/_components/ui/toast-context";
import {
  updatePreferenceAction,
  type PreferenceField,
} from "@/app/_actions/preferences";

// The live counterparts to the previews in settings-primitives.tsx.
//
// This is the only client code settings ships, and a section imports from it
// only for rows it has actually activated. Sections that are still previews
// keep using the server-safe primitives and keep shipping no JavaScript at all.
//
// Every control here saves the moment it changes. There is no submit button, so
// the write has to feel instant and has to be honest when it fails: the value
// moves optimistically, then falls back to what the server still has if the
// action returns a message.


type ControlProps<Value extends string> = {
  field: PreferenceField;
  /** The stored value. The source of truth the optimistic value falls back to. */
  value: Value;
  /** Named for screen readers, since the visible label lives in the row. */
  label: string;
};

/**
 * Shared save behaviour.
 *
 * `useOptimistic` has to be driven from inside a transition, which is also what
 * gives us `pending`, so the two hooks come as a pair rather than by choice.
 */
function usePreferenceControl<Value extends string>(
  field: PreferenceField,
  value: Value,
) {
  const { show } = useToast();
  const [pending, startTransition] = useTransition();
  const [optimisticValue, setOptimisticValue] = useOptimistic(value);

  function save(next: Value) {
    if (next === optimisticValue) {
      return;
    }

    startTransition(async () => {
      setOptimisticValue(next);

      const result = await updatePreferenceAction(field, next);

      // React discards the optimistic value when the transition ends, so a
      // failure needs no manual revert — the control snaps back to the server's
      // value on its own. All that is left is saying so.
      if (result.message) {
        show({ tone: "error", message: result.message });
      }
    });
  }

  return { optimisticValue, pending, save };
}

export function PreferenceSelect<Value extends string>({
  field,
  value,
  label,
  options,
}: ControlProps<Value> & {
  options: ReadonlyArray<{ value: string; label: string }>;
}) {
  const { optimisticValue, pending, save } = usePreferenceControl(field, value);

  return (
    <select
      aria-label={label}
      value={optimisticValue}
      onChange={(event) => save(event.target.value as Value)}
      className={selectClasses({ pending })}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

export function PreferenceSegmented<Value extends string>({
  field,
  value,
  label,
  options,
}: ControlProps<Value> & {
  options: ReadonlyArray<{ value: Value; label: string }>;
}) {
  const { optimisticValue, pending, save } = usePreferenceControl(field, value);

  return (
    // `radiogroup` rather than `tablist`, for the reason given on
    // SettingsSegmented: the settings rail is this screen's tablist.
    <div role="radiogroup" aria-label={label} className={segmentedGroupClasses({ pending })}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === optimisticValue}
          onClick={() => save(option.value)}
          className={segmentedOptionClasses(option.value === optimisticValue)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/**
 * A live toggle.
 *
 * Booleans travel as "true"/"false" strings rather than getting their own
 * action signature: one action shape keeps the optimistic handling in
 * `usePreferenceControl` identical for every control, and the field union on
 * the server is what decides how the value is read.
 */
export function PreferenceToggle({
  field,
  checked,
  label,
}: {
  field: PreferenceField;
  checked: boolean;
  label: string;
}) {
  const { optimisticValue, pending, save } = usePreferenceControl(
    field,
    checked ? "true" : "false",
  );
  const isChecked = optimisticValue === "true";

  return (
    <button
      type="button"
      role="switch"
      aria-checked={isChecked}
      aria-label={label}
      onClick={() => save(isChecked ? "false" : "true")}
      className={toggleTrackClasses(isChecked, { pending })}
    >
      <span className={toggleKnobClasses} />
    </button>
  );
}
