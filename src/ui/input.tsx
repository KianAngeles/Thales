import type { InputHTMLAttributes, Ref } from "react";

type InputProps = InputHTMLAttributes<HTMLInputElement> & {
  ref?: Ref<HTMLInputElement>;
};

export function Input({ className, ...props }: InputProps) {
  return (
    <input
      className={[
        "h-12 w-full rounded-2xl border border-border bg-surface px-4 text-sm text-foreground outline-none placeholder:text-muted/80 focus:border-primary focus:ring-4 focus:ring-ring",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      {...props}
    />
  );
}
