import type { HTMLAttributes } from "react";

// Loading placeholder. The pulse is authored in globals.css so it can be
// switched off by the same two triggers as every other animation in this app:
// the OS asking for less motion, and the Appearance preference.

export function Skeleton({ className, ...props }: HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      aria-hidden
      className={["skeleton block rounded-control", className].filter(Boolean).join(" ")}
      {...props}
    />
  );
}
