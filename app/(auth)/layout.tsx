import type { ReactNode } from "react";
import { SiteMark } from "@/src/ui/layout/site-mark";

// Sign-in, sign-up and onboarding: the mark in the corner and one centred
// column. Each page brings its own h1, so this layout has no heading.
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="flex h-14 shrink-0 items-center px-5 sm:px-8">
        <SiteMark />
      </header>
      <main className="flex flex-1 justify-center px-5 pb-16 pt-6 sm:items-center sm:px-8 sm:pt-0">
        {children}
      </main>
    </div>
  );
}
