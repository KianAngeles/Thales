import type { ComponentProps } from "react";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

type ButtonProps = ComponentProps<"button"> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
};

// Graphite: flat, 8px, a 1px border, no lift and no glow. `primary` is the
// one white-on-black (dark) / black-on-white (light) action on a screen.
const baseClassName =
  "touch-target relative inline-flex items-center justify-center gap-2 rounded-control border text-ui font-medium transition-[background-color,border-color,color] duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50";

const variantClassNames: Record<ButtonVariant, string> = {
  primary:
    "border-transparent bg-primary text-on-primary hover:bg-primary-strong",
  secondary:
    "border-border-strong bg-transparent text-foreground hover:border-border-stronger hover:bg-surface",
  ghost:
    "border-transparent bg-transparent text-foreground hover:bg-surface-2",
  // Amber is the only colour Graphite has, and destructive actions are one of
  // the things it is reserved for.
  danger:
    "border-warning/45 bg-transparent text-warning hover:bg-warning/10",
};

const sizeClassNames: Record<ButtonSize, string> = {
  sm: "h-8 px-3",
  md: "h-9 px-4",
  lg: "h-10 px-5",
};

/** The look of a disabled button, for ones that keep the focus while they work. */
export const busyLook = "aria-disabled:cursor-not-allowed aria-disabled:opacity-50";

export function buttonVariants({
  variant = "primary",
  size = "md",
  className,
}: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
} = {}) {
  return [baseClassName, variantClassNames[variant], sizeClassNames[size], className]
    .filter(Boolean)
    .join(" ");
}

export function Button({
  className,
  variant = "primary",
  size = "md",
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={buttonVariants({ variant, size, className })}
      {...props}
    />
  );
}
