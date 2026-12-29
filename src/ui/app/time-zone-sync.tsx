"use client";

import { useEffect } from "react";
import { syncTimeZoneAction } from "@/src/features/settings/actions/preferences";
import { trackAction } from "@/src/ui/app/pending-actions";

export function TimeZoneSync({ storedTimeZone }: { storedTimeZone: string | null }) {
  useEffect(() => {
    const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;

    if (!detected || detected === storedTimeZone) {
      return;
    }

    // Nothing depends on this resolving: the streak falls back to UTC until
    // it lands, and the next page load tries again.
    void trackAction(syncTimeZoneAction(detected)).catch(() => {});
  }, [storedTimeZone]);

  return null;
}
