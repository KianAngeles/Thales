"use client";

import { useEffect, useState } from "react";
import { CONTACT_ADDRESS } from "@/src/features/support/domain/report-link";

const COPIED_MS = 2_000;

/**
 * The address as text, with a button that copies it. Also drawn on the global
 * error page, so it has to read well without styles.
 */
export function CopyAddress({ className, buttonClassName }: { className?: string; buttonClassName?: string }) {
  const [state, setState] = useState<"ready" | "copied" | "refused">("ready");

  useEffect(() => {
    if (state !== "copied") return;
    const timer = setTimeout(() => setState("ready"), COPIED_MS);
    return () => clearTimeout(timer);
  }, [state]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(CONTACT_ADDRESS);
      setState("copied");
    } catch {
      // Refused, or a browser without a clipboard.
      setState("refused");
    }
  }

  return (
    <div className={className}>
      <span>{CONTACT_ADDRESS}</span>{" "}
      {/* The error pages are alerts, which would be read out whole each time
          these words change. The status below says it instead. */}
      <button type="button" aria-live="off" onClick={copy} className={buttonClassName}>
        {state === "copied" ? "Copied" : "Copy address"}
      </button>{" "}
      <span role="status" className={state === "refused" ? undefined : "sr-only"}>
        {state === "copied" ? "Copied" : state === "refused" ? "Could not copy it. Select the address instead." : null}
      </span>
    </div>
  );
}
