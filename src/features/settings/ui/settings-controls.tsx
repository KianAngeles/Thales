"use client";

import { useOptimistic, useTransition } from "react";
import {
  segmentedGroupClasses,
  segmentedOptionClasses,
  selectClasses,
  toggleKnobClasses,
  toggleTrackClasses,
} from "@/src/features/settings/ui/settings-control-styles";
import { useToast } from "@/src/ui/toast-context";
import {
  updatePreferenceAction,
  type PreferenceField,
} from "@/src/features/settings/actions/preferences";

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
 * One control's save state: what to render, whether a write is in flight, and
 * how to start the next one.
 *
 * Named as a type rather than inferred so a control can be handed a control it
 * does not own — which is what lets two rows share a single value. See
 * `PreferenceSwitch`.
 */
export type PreferenceControl<Value extends string> = {
  optimisticValue: Value;
  pending: boolean;
  save: (next: Value) => void;
};

/**
 * Shared save behaviour.
 *
 * `useOptimistic` has to be driven from inside a transition, which is also what
 * gives us `pending`, so the two hooks come as a pair rather than by choice.
 *
 * Exported because a section occasionally needs the value before the control
 * does: a row that gates on another row's setting has to read the optimistic
 * value, not the stored one, or it would lag a round trip behind the toggle
 * the user just flipped.
 */
export function usePreferenceControl<Value extends string>(
  field: PreferenceField,
  value: Value,
): PreferenceControl<Value> {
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
  disabled = false,
}: ControlProps<Value> & {
  options: ReadonlyArray<{ value: string; label: string }>;
  /**
   * For a setting that only means something while another one is on. The row
   * stays visible and keeps its value — it is unreachable, not unset — and the
   * write is still saved, so turning the gate back on restores the choice
   * rather than a default.
   */
  disabled?: boolean;
}) {
  const { optimisticValue, pending, save } = usePreferenceControl(field, value);

  return (
    <select
      aria-label={label}
      value={optimisticValue}
      disabled={disabled}
      onChange={(event) => save(event.target.value as Value)}
      className={selectClasses({ disabled, pending })}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

/**
 * Arrow keys for a radio group, as the radio pattern expects: the group is one
 * Tab stop (the checked option), and the arrows move to the next or previous
 * option and choose it. Home and End jump to the ends.
 */
export function radioGroupKeyDown<Value extends string>(
  event: React.KeyboardEvent<HTMLElement>,
  values: ReadonlyArray<Value>,
  current: Value,
  choose: (next: Value) => void,
) {
  const index = values.indexOf(current);
  let next: number | null = null;

  if (event.key === "ArrowRight" || event.key === "ArrowDown") {
    next = (index + 1) % values.length;
  } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
    next = (index - 1 + values.length) % values.length;
  } else if (event.key === "Home") {
    next = 0;
  } else if (event.key === "End") {
    next = values.length - 1;
  }

  if (next === null) {
    return;
  }

  event.preventDefault();
  choose(values[next]);
  event.currentTarget
    .querySelectorAll<HTMLElement>('[role="radio"]')
    [next]?.focus();
}

/** The checked option takes the group's one Tab stop; the first if none is. */
export function radioTabIndex<Value extends string>(
  values: ReadonlyArray<Value>,
  current: Value,
  value: Value,
) {
  return value === current || (!values.includes(current) && value === values[0]) ? 0 : -1;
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
  const values = options.map((option) => option.value);

  return (
    // `radiogroup`: one choice from a few, chosen the moment it is picked.
    <div
      role="radiogroup"
      aria-label={label}
      onKeyDown={(event) => radioGroupKeyDown(event, values, optimisticValue, save)}
      className={segmentedGroupClasses({ pending })}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === optimisticValue}
          tabIndex={radioTabIndex(values, optimisticValue, option.value)}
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
  const control = usePreferenceControl(field, checked ? "true" : "false");

  return <PreferenceSwitch control={control} label={label} />;
}

/**
 * The same switch, over a control the caller owns.
 *
 * `PreferenceToggle` is this plus a hook call, and is what a row uses when its
 * setting stands alone. This form is for the case where something else on the
 * screen also has to know the value — the caller holds the single control and
 * both readers see the same optimistic value, instead of a second copy that
 * can disagree with the first mid-write.
 */
export function PreferenceSwitch({
  control,
  label,
}: {
  control: PreferenceControl<"true" | "false">;
  label: string;
}) {
  const { optimisticValue, pending, save } = control;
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
