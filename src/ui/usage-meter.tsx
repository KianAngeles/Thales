import type { UsageBand } from "@/src/features/usage/domain/limits";

// The bar itself, with no opinion about what is being measured. Two quiz
// runners were already drawing this shape by hand; they use this now, so a
// progress bar looks the same everywhere and is announced properly in one
// place rather than nowhere.

// Neutral until the allowance is close to running out; amber is a warning, so
// it is the only colour the bar ever takes.
const bandFillClassNames: Record<UsageBand, string> = {
  low: "bg-foreground",
  moderate: "bg-foreground",
  high: "bg-foreground",
  nearing: "bg-warning",
  reached: "bg-warning",
};

type ProgressBarProps = {
  /** 0–100. Clamped, so a caller cannot overdraw the track. */
  percent: number;
  /**
   * What a screen reader says instead of the bare number. Colour alone never
   * carries the state — the percentage is always written out nearby too.
   */
  label: string;
  valueText?: string | undefined;
  fillClassName?: string | undefined;
  /** Replaces the track colour, for surfaces the default disappears against. */
  trackClassName?: string | undefined;
  className?: string | undefined;
};

export function ProgressBar({
  percent,
  label,
  valueText,
  fillClassName = "bg-primary",
  trackClassName = "bg-active",
  className,
}: ProgressBarProps) {
  const clamped = Math.min(100, Math.max(0, Math.round(percent)));

  return (
    <div
      role="progressbar"
      aria-valuenow={clamped}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label}
      aria-valuetext={valueText ?? `${clamped}%`}
      className={[
        "h-1.5 overflow-hidden rounded-full",
        trackClassName,
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div
        className={[
          "h-full rounded-full transition-[width] duration-500 ease-out",
          fillClassName,
        ].join(" ")}
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}

type UsageMeterProps = {
  percent: number;
  band: UsageBand;
  label?: string | undefined;
  className?: string | undefined;
};

/** The allowance bar, coloured by which band the percentage falls in. */
export function UsageMeter({
  percent,
  band,
  label = "AI usage",
  className,
}: UsageMeterProps) {
  return (
    <ProgressBar
      percent={percent}
      label={label}
      valueText={`${Math.round(percent)}% of your daily AI allowance used`}
      fillClassName={bandFillClassNames[band]}
      className={className}
    />
  );
}
