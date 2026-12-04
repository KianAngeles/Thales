import type { ReactNode } from "react";
import {
  segmentedGroupClasses,
  segmentedOptionClasses,
  selectClasses,
  toggleKnobClasses,
  toggleTrackClasses,
} from "@/src/features/settings/ui/settings-control-styles";

// The row vocabulary every settings section is written in.
//
// Deliberately server-safe — no "use client" and no handlers. Most of what
// settings shows today is either read-only or a disabled preview of a control
// that has nothing behind it yet, and neither needs to reach the browser. A
// section only becomes a client component on the day it gains state, and then
// only that section.

/** A stable heading id from the section's title, so the panel can name itself. */
function sectionHeadingId(title: string) {
  return `settings-heading-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
}

/**
 * A section's header and rows. The header is the top of the panel's scroll
 * area and stays put while the rows move under it. In the overlay the close
 * button sits over its top-right corner, which is what the right padding
 * leaves room for.
 */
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
  const headingId = sectionHeadingId(title);

  return (
    <section aria-labelledby={headingId}>
      <header className="sticky top-0 z-10 border-b border-border bg-background py-3.5 pl-5 pr-14 md:pl-6 md:pr-16 md:pt-[18px]">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id={headingId} className="text-[16px] font-semibold text-foreground">
            {title}
          </h2>
          {comingSoon ? (
            <span className="rounded-[4px] border border-border-strong px-1.5 text-label text-faint">
              Coming soon
            </span>
          ) : null}
        </div>

        {description ? (
          <p className="mt-0.5 max-w-2xl text-meta leading-normal text-faint">{description}</p>
        ) : null}
      </header>

      <div className="px-5 pb-6 pt-1 md:px-6">{children}</div>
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
  tone = "default",
}: {
  label: string;
  description?: string;
  control: ReactNode;
  /** `danger` colours the label too, for a row whose action deletes something. */
  tone?: "default" | "danger";
}) {
  return (
    // `row-density` carries the padding so compact mode can change it without
    // this file knowing which density is active.
    <div className="row-density flex flex-col gap-2.5 border-b border-border last:border-b-0 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div className="min-w-0 flex-1">
        <p className={"text-ui font-medium " + (tone === "danger" ? "text-warning" : "text-foreground")}>
          {label}
        </p>
        {description ? (
          <p className="mt-0.5 max-w-xl text-meta leading-normal text-faint">{description}</p>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center sm:justify-end">{control}</div>
    </div>
  );
}

/** A row that reports a fact rather than offering a choice. */
export function SettingsValue({
  children,
  tone = "default",
  mono = false,
}: {
  children: ReactNode;
  /** `muted` for a fact that is an absence, such as "Not set". */
  tone?: "default" | "muted";
  /** For counts, which read better in the mono face. */
  mono?: boolean;
}) {
  return (
    <span
      className={[
        "text-ui",
        tone === "muted" ? "text-faint" : "text-foreground",
        mono ? "font-mono tabular-nums" : "",
      ].join(" ")}
    >
      {children}
    </span>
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
