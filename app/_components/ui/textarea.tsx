import type { TextareaHTMLAttributes } from "react";

type TextareaProps = TextareaHTMLAttributes<HTMLTextAreaElement>;

export function Textarea({ className, ...props }: TextareaProps) {
  return (
    <textarea
      className={[
        "min-h-[220px] w-full rounded-[24px] border border-border bg-surface px-4 py-3 text-sm leading-7 text-foreground outline-none placeholder:text-muted/80 focus:border-primary focus:ring-4 focus:ring-ring",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      {...props}
    />
  );
}
