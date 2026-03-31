import type { HTMLAttributes } from "react";

type BadgeProps = HTMLAttributes<HTMLSpanElement> & {
  tone?: "neutral" | "primary" | "success";
};

const toneClassNames: Record<NonNullable<BadgeProps["tone"]>, string> = {
  neutral: "border-border bg-surface text-muted",
  primary: "border-primary/15 bg-primary/10 text-primary",
  success: "border-success/15 bg-success/10 text-success",
};

export function Badge({
  className,
  tone = "neutral",
  ...props
}: BadgeProps) {
  return (
    <span
      className={[
        "inline-flex items-center rounded-full border px-3 py-1 text-xs font-semibold uppercase tracking-[0.18em]",
        toneClassNames[tone],
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      {...props}
    />
  );
}
