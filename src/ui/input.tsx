import type { InputHTMLAttributes, Ref } from "react";

type InputProps = InputHTMLAttributes<HTMLInputElement> & {
  ref?: Ref<HTMLInputElement>;
};

export function Input({ className, ...props }: InputProps) {
  return (
    <input
      className={[
        "h-9 w-full rounded-control border border-border-strong bg-surface px-3 text-ui text-foreground outline-none placeholder:text-faint focus:border-border-stronger focus:ring-2 focus:ring-ring",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      {...props}
    />
  );
}
