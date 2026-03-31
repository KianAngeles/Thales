import type { ButtonHTMLAttributes } from "react";

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost";
  size?: "sm" | "md" | "lg";
};

const baseClassName =
  "inline-flex items-center justify-center rounded-full border text-sm font-semibold tracking-[0.02em] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-55";

const variantClassNames: Record<NonNullable<ButtonProps["variant"]>, string> = {
  primary:
    "border-primary bg-primary text-white hover:-translate-y-0.5 hover:bg-primary-strong",
  secondary:
    "border-border bg-surface text-foreground hover:-translate-y-0.5 hover:bg-surface-strong",
  ghost:
    "border-transparent bg-transparent text-foreground hover:bg-surface-strong/70",
};

const sizeClassNames: Record<NonNullable<ButtonProps["size"]>, string> = {
  sm: "h-10 px-4",
  md: "h-11 px-5",
  lg: "h-12 px-6",
};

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
      className={[
        baseClassName,
        variantClassNames[variant],
        sizeClassNames[size],
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      {...props}
    />
  );
}
