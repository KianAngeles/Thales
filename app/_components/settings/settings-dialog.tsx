"use client";

import { useCallback, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Dialog } from "@/app/_components/ui/dialog";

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
    <Dialog open onClose={close} title="Settings" size="xl">
      {/* Dialog ships no close button of its own; every caller supplies one. */}
      <button
        type="button"
        onClick={close}
        aria-label="Close settings"
        className="absolute right-5 top-5 flex size-9 items-center justify-center rounded-full text-muted transition-colors hover:bg-surface-strong hover:text-foreground"
      >
        <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className="size-4">
          <path
            d="M5.5 5.5l9 9m0-9l-9 9"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      </button>

      {children}
    </Dialog>
  );
}
