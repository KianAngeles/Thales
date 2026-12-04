"use client";

import { useCallback, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Dialog } from "@/src/ui/dialog";

/**
 * The overlay shell around settings, opened by the route that intercepts
 * /settings.
 *
 * It is always open: the route being mounted is what "open" means here, so
 * closing is a navigation rather than a state change. `router.back()` unwinds
 * the entry the Link pushed, which puts the reader back where they were with
 * the URL they had — and keeps browser Forward working as a reopen.
 *
 * Deliberately thin. Everything it wraps stays a server component.
 */
export function SettingsDialog({ children }: { children: ReactNode }) {
  const router = useRouter();
  const close = useCallback(() => router.back(), [router]);

  return (
    <Dialog open onClose={close} title="Settings" layout="bare">
      {/* Dialog ships no close button of its own; every caller supplies one.
          First in the panel so it is where focus lands on open, and pinned to
          the corner the section header leaves free. */}
      <button
        type="button"
        onClick={close}
        aria-label="Close settings"
        className="absolute right-3 top-3 z-20 flex size-[30px] items-center justify-center rounded-control text-muted transition-colors hover:bg-surface-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:right-5 md:top-4"
      >
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className="size-[15px]">
          <path d="M6 6l12 12M18 6 6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      </button>

      {children}
    </Dialog>
  );
}
