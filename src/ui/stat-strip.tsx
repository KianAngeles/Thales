import type { ReactNode } from "react";

// The bordered run of headline numbers that opens most of the study surfaces:
// four across a library, three across a result, two inside a panel. One
// component so the type scale and the divider treatment stay identical
// wherever it appears.

export type Stat = {
  label: string;
  value: ReactNode;
  /** Colours the label, for a figure that carries a verdict. */
  tone?: "muted" | "primary" | "success" | "warning" | "error";
  /** Colours the value instead of the label, e.g. a negative trend. */
  valueTone?: "foreground" | "primary" | "success" | "warning" | "error";
};

const labelToneClassNames: Record<NonNullable<Stat["tone"]>, string> = {
  muted: "text-faint",
  primary: "text-foreground",
  success: "text-foreground",
  warning: "text-warning",
  error: "text-warning",
};

const valueToneClassNames: Record<NonNullable<Stat["valueTone"]>, string> = {
  foreground: "text-foreground",
  primary: "text-foreground",
  success: "text-foreground",
  warning: "text-warning",
  error: "text-warning",
};

// Written out rather than interpolated: Tailwind scans source text, so a
// class built from a variable at runtime is a class that never gets generated.
const columnClassNames: Record<number, string> = {
  1: "grid-cols-1",
  2: "grid-cols-2",
  // Three stay in one row on a phone, where stacking turned three numbers
  // into a column taller than the screen. The cells tighten to fit below.
  3: "grid-cols-3",
  4: "grid-cols-2 sm:grid-cols-4",
  5: "grid-cols-2 sm:grid-cols-5",
};

type StatStripProps = {
  stats: Stat[];
  className?: string;
};

export function StatStrip({ stats, className }: StatStripProps) {
  return (
    <dl
      // Separators are the 1px grid gap showing the container's colour through,
      // not borders on the cells. Borders would leave a stray edge wherever the
      // grid wrapped to a new row; a gap cannot.
      className={[
        "grid gap-px overflow-hidden rounded-panel border border-border bg-border",
        columnClassNames[stats.length] ?? "grid-cols-2",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {stats.map((stat) => (
        <div key={stat.label} className="min-w-0 bg-background px-3 py-3 sm:px-[18px] sm:py-4">
          <dt
            className={[
              "text-label font-medium sm:text-meta",
              labelToneClassNames[stat.tone ?? "muted"],
            ].join(" ")}
          >
            {stat.label}
          </dt>
          <dd
            className={[
              "mt-1 font-mono text-title font-medium sm:text-figure",
              valueToneClassNames[stat.valueTone ?? "foreground"],
            ].join(" ")}
          >
            {stat.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
