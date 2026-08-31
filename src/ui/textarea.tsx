import type { Ref, TextareaHTMLAttributes } from "react";

type TextareaProps = TextareaHTMLAttributes<HTMLTextAreaElement> & {
  ref?: Ref<HTMLTextAreaElement>;
};

export function Textarea({ className, ...props }: TextareaProps) {
  return (
    <textarea
      className={[
        // Placeholder text is held at the full muted token rather than a
        // faded version of it: muted already sits close to the 4.5:1 floor
        // on surface, so any further dilution drops below it.
        "min-h-[220px] w-full rounded-[24px] border border-border bg-surface px-4 py-3 text-sm leading-7 text-foreground outline-none placeholder:text-muted focus:border-primary focus:ring-4 focus:ring-ring",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      {...props}
    />
  );
}
