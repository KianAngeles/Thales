import type { HTMLAttributes } from "react";

type BadgeProps = HTMLAttributes<HTMLSpanElement> & {
  tone?: "neutral" | "primary" | "success" | "warning" | "error";
  /**
   * `sm` is the status chip inside a card header or a table row; `md` is the
   * same chip a step larger. Graphite has no eyebrow pill: neither size is
   * uppercased or letter-spaced.
   */
  size?: "sm" | "md";
};

// Monochrome except for amber, which marks a warning. `primary` and `success`
// are kept as values so existing call sites compile; they render as a slightly
// stronger neutral rather than a colour. `error` is a warning in Graphite.
const toneClassNames: Record<NonNullable<BadgeProps["tone"]>, string> = {
  neutral: "border-border-strong text-muted",
  primary: "border-border-stronger text-foreground",
  success: "border-border-stronger text-foreground",
  warning: "border-warning/45 text-warning",
  error: "border-warning/45 text-warning",
};

const sizeClassNames: Record<NonNullable<BadgeProps["size"]>, string> = {
  sm: "px-2 py-px text-label",
  md: "px-2.5 py-0.5 text-meta",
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
        "inline-flex items-center whitespace-nowrap rounded-full border bg-transparent font-medium",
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
