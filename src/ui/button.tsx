import type { ButtonHTMLAttributes } from "react";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
};

const baseClassName =
  "relative inline-flex items-center justify-center gap-2 rounded-full border text-sm font-semibold tracking-[0.01em] transition-[transform,box-shadow,background-color,border-color,color] duration-200 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-55 disabled:hover:translate-y-0 disabled:hover:shadow-none";

const variantClassNames: Record<ButtonVariant, string> = {
  primary:
    "border-transparent bg-primary text-on-primary shadow-[inset_0_1px_0_0_rgba(255,255,255,0.2),0_10px_24px_-10px_color-mix(in_srgb,var(--primary)_60%,transparent)] hover:-translate-y-1 hover:bg-primary-strong hover:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.24),0_18px_32px_-12px_color-mix(in_srgb,var(--primary)_65%,transparent)] active:translate-y-0 active:shadow-[inset_0_1px_2px_0_rgba(0,0,0,0.2)]",
  secondary:
    "border-border bg-surface text-foreground shadow-[var(--shadow-soft)] hover:-translate-y-1 hover:border-primary/25 hover:bg-surface-strong hover:shadow-[var(--shadow-soft-strong)] active:translate-y-0 active:shadow-[var(--shadow-soft)]",
  ghost:
    "border-transparent bg-transparent text-foreground hover:-translate-y-px hover:bg-surface-strong/70 active:translate-y-0",
  danger:
    "border-transparent bg-error/10 text-error shadow-[0_1px_2px_0_color-mix(in_srgb,var(--error)_20%,transparent)] hover:-translate-y-1 hover:bg-error hover:text-white hover:shadow-[0_16px_30px_-14px_color-mix(in_srgb,var(--error)_55%,transparent)] active:translate-y-0",
};

const sizeClassNames: Record<ButtonSize, string> = {
  sm: "h-10 px-4",
  md: "h-11 px-5",
  lg: "h-12 px-6",
};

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
