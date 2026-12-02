import type { Ref, TextareaHTMLAttributes } from "react";

type TextareaProps = TextareaHTMLAttributes<HTMLTextAreaElement> & {
  ref?: Ref<HTMLTextAreaElement>;
};

export function Textarea({ className, ...props }: TextareaProps) {
  return (
    <textarea
      className={[
        // Placeholder is the faint token, never a faded version of it: faint
        // is already the lowest text colour that holds 4.5:1 on surface.
        "min-h-[220px] w-full rounded-control border border-border-strong bg-surface px-3 py-2.5 text-reading text-foreground outline-none placeholder:text-faint focus:border-border-stronger focus:ring-2 focus:ring-ring",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      {...props}
    />
  );
}
