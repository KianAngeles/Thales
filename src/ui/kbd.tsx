import type { HTMLAttributes } from "react";

// A keyboard key. The quiz runner and the question card had this exact class
// string written out twice; the flashcard review needs it too now that it has
// a keyboard loop of its own.

export function Kbd({ className, ...props }: HTMLAttributes<HTMLElement>) {
  return (
    <kbd
      className={[
        "inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-lg border border-border bg-background/70 px-1.5 font-mono text-xs font-semibold text-muted",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      {...props}
    />
  );
}
