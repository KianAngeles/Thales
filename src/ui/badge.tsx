import type { HTMLAttributes } from "react";

type BadgeProps = HTMLAttributes<HTMLSpanElement> & {
  tone?: "neutral" | "primary" | "success" | "warning" | "error";
  /**
   * `md` is the page eyebrow. `sm` is the status pill that sits inside a card
   * header or a table row, where the eyebrow's tracking is too airy to read at
   * a glance.
   */
  size?: "sm" | "md";
};

const toneClassNames: Record<NonNullable<BadgeProps["tone"]>, string> = {
  neutral: "border-border bg-surface text-muted",
  primary: "border-primary/15 bg-primary/10 text-primary",
  success: "border-success/15 bg-success/10 text-success",
  warning: "border-warning/15 bg-warning/10 text-warning",
  error: "border-error/15 bg-error/10 text-error",
};

const sizeClassNames: Record<NonNullable<BadgeProps["size"]>, string> = {
  sm: "px-2.5 py-0.5 text-[11px] tracking-[0.14em]",
  md: "px-3 py-1 text-xs tracking-[0.18em]",
};

export function Badge({
  className,
  tone = "neutral",
  size = "md",
  ...props
}: BadgeProps) {
  return (
    <span
      className={[
        "inline-flex items-center whitespace-nowrap rounded-full border font-semibold uppercase",
        sizeClassNames[size],
        toneClassNames[tone],
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      {...props}
    />
  );
}
