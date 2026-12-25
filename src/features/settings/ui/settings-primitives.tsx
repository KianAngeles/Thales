import type { ReactNode } from "react";
import {
  segmentedGroupClasses,
  segmentedOptionClasses,
} from "@/src/features/settings/ui/settings-control-styles";
import type { SettingsSectionId } from "@/src/features/settings/ui/settings-sections";

// The row vocabulary every settings section is written in.
//
// Deliberately server-safe — no "use client" and no handlers. The frame, the
// read-only values and the one disabled preview need no JavaScript; live
// controls come from settings-controls.tsx, row by row.

/**
 * One section of the settings page: a heading, a one-line description, then
 * its rows in a single bordered card.
 *
 * The id is the anchor the section nav links to (`/settings#appearance`), and
 * the scroll margin keeps the heading clear of the sticky chip row on a phone.
 */
export function SettingsSection({
  id,
  title,
  description,
  before,
  note,
  bare = false,
  children,
}: {
  id: SettingsSectionId;
  title: string;
  description?: ReactNode;
  /** Drawn between the heading and the card, such as the theme tiles. */
  before?: ReactNode;
  /** A standing note under the card. */
  note?: string;
  /** Children that are already a card of their own, such as the usage card. */
  bare?: boolean;
  children: ReactNode;
}) {
  const headingId = `settings-heading-${id}`;

  return (
    <section id={id} aria-labelledby={headingId} className="flex scroll-mt-16 flex-col gap-2.5 md:scroll-mt-6">
      <div className="flex flex-col gap-0.5">
        <h2 id={headingId} className="text-reading font-semibold text-foreground">
          {title}
        </h2>
        {description ? (
          <p className="text-meta leading-normal text-faint">{description}</p>
        ) : null}
      </div>

      {before}

      {bare ? children : <div className="rounded-panel border border-border">{children}</div>}

      {note ? (
        <div className="flex items-start gap-2.5 rounded-panel border border-border bg-surface px-4 py-3">
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="mt-0.5 size-3.5 shrink-0 text-faint">
            <circle cx="12" cy="12" r="9" />
            <path d="M12 11v5M12 8h.01" />
          </svg>
          <p className="text-meta leading-normal text-muted">{note}</p>
        </div>
      ) : null}
    </section>
  );
}

/**
 * One setting: what it is on the left, the control on the right, inside the
 * section's card. Each row draws the divider above itself, so a dialog a row
 * component renders beside its row never picks one up.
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
    <div className="row-density flex flex-col gap-2.5 border-t border-border px-4 first:border-t-0 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div className="min-w-0 flex-1">
        <p className={"break-words text-ui font-medium " + (tone === "danger" ? "text-warning" : "text-foreground")}>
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

/**
 * A segmented control shown disabled, for a choice that is not built yet.
 * `radiogroup`, like the live PreferenceSegmented: one value from a few.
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
