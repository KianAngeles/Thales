import type { HTMLAttributes } from "react";

// A keyboard key. The quiz runner and the question card had this exact class
// string written out twice; the flashcard review needs it too now that it has
// a keyboard loop of its own.

export function Kbd({ className, ...props }: HTMLAttributes<HTMLElement>) {
  return (
    <kbd
      className={[
        "inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-[4px] border border-border-strong bg-transparent px-1 font-mono text-label text-faint",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      {...props}
    />
  );
}
