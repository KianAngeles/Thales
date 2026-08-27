import type { ReactNode } from "react";
import { Badge } from "@/app/_components/ui/badge";
import {
  segmentedGroupClasses,
  segmentedOptionClasses,
  selectClasses,
  toggleKnobClasses,
  toggleTrackClasses,
} from "@/app/_components/settings/settings-control-styles";

// The row vocabulary every settings section is written in.
//
// Deliberately server-safe — no "use client" and no handlers. Most of what
// settings shows today is either read-only or a disabled preview of a control
// that has nothing behind it yet, and neither needs to reach the browser. A
// section only becomes a client component on the day it gains state, and then
// only that section.

export function SettingsSection({
  title,
  description,
  comingSoon = false,
  children,
}: {
  title: string;
  description?: string;
  /** Marks a section whose controls are a preview rather than a broken UI. */
  comingSoon?: boolean;
  children: ReactNode;
}) {
  return (
    <section className="space-y-1">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-serif text-xl text-foreground">{title}</h3>
        {comingSoon ? <Badge tone="neutral">Coming soon</Badge> : null}
      </div>

      {description ? (
        <p className="max-w-xl text-sm leading-7 text-muted">{description}</p>
      ) : null}

      <div className="pt-3">{children}</div>
    </section>
  );
}

/**
 * One setting: what it is on the left, the control on the right.
 *
 * Stacks below `sm` rather than squeezing — a segmented control and a label
 * sharing a narrow line leaves neither readable.
 */
export function SettingsRow({
  label,
  description,
  control,
}: {
  label: string;
  description?: string;
  control: ReactNode;
}) {
  return (
    // `row-density` carries the padding so compact mode can change it without
    // this file knowing which density is active.
    <div className="row-density flex flex-col gap-3 border-t border-border/60 first:border-t-0 first:pt-0 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div className="min-w-0 sm:max-w-sm">
        <p className="text-sm font-semibold text-foreground">{label}</p>
        {description ? (
          <p className="mt-1 text-sm leading-6 text-muted">{description}</p>
        ) : null}
      </div>
      <div className="shrink-0 sm:text-right">{control}</div>
    </div>
  );
}

/** A row that reports a fact rather than offering a choice. */
export function SettingsValue({ children }: { children: ReactNode }) {
  return (
    <span className="text-sm font-semibold text-foreground">{children}</span>
  );
}

export function SettingsToggle({
  checked = false,
  disabled = false,
  label,
}: {
  checked?: boolean;
  disabled?: boolean;
  /** Named for screen readers, since the visible label lives in the row. */
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={toggleTrackClasses(checked, { disabled })}
    >
      <span className={toggleKnobClasses} />
    </button>
  );
}

/**
 * A pill group, matching the tablist in the add-document dialog.
 *
 * `radiogroup` rather than `tablist`: the settings rail is the tablist on this
 * screen, and a second one inside a panel would make "which tab am I on?"
 * ambiguous to a screen reader.
 */
export function SettingsSegmented({
  label,
  options,
  value,
  disabled = false,
}: {
  label: string;
  options: ReadonlyArray<{ value: string; label: string }>;
  value: string;
  disabled?: boolean;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={segmentedGroupClasses({ disabled })}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          disabled={disabled}
          className={segmentedOptionClasses(option.value === value, {
            disabled,
          })}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function SettingsSelect({
  label,
  options,
  value,
  disabled = false,
}: {
  label: string;
  options: ReadonlyArray<{ value: string; label: string }>;
  value: string;
  disabled?: boolean;
}) {
  return (
    <select
      aria-label={label}
      // Rendered on the server with no handler, so the value is fixed:
      // defaultValue rather than value keeps React from warning about a
      // controlled field with no onChange.
      defaultValue={value}
      disabled={disabled}
      className={selectClasses({ disabled })}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}
