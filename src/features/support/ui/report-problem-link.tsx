"use client";

import type { MouseEvent } from "react";
import {
  CONTACT_ADDRESS,
  PLAIN_REPORT_LINK,
  reportLink,
} from "@/src/features/support/domain/report-link";

/**
 * Some browsers fire beforeunload for an email link, though the page stays, and
 * unsaved work would then ask before leaving. Hides that one event. The timer is
 * for browsers that fire none, so that a real leave still asks.
 */
function hideOwnLeave() {
  const hide = (event: Event) => event.stopImmediatePropagation();

  // Capture comes before the guards, which listen on the window too.
  window.addEventListener("beforeunload", hide, { capture: true, once: true });
  window.setTimeout(() => window.removeEventListener("beforeunload", hide, true), 1000);
}

// Also drawn on the global error page: no router, no context, no styles of its own.
export function ReportProblemLink({
  label = "Report a problem",
  reference,
  messageId,
  showAddress,
  role,
  className,
}: {
  label?: "Report a problem" | "Report";
  reference?: string;
  messageId?: string;
  showAddress?: boolean;
  role?: "menuitem";
  className?: string;
}) {
  // Set during the click, so the browser follows where the student is now.
  function fillIn(event: MouseEvent<HTMLAnchorElement>) {
    event.currentTarget.href = reportLink({
      path: window.location.pathname,
      time: new Date(),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      reference,
      messageId,
    });
    hideOwnLeave();
  }

  const link = (
    <a href={PLAIN_REPORT_LINK} onClick={fillIn} role={role} className={className}>
      {label}
    </a>
  );

  if (!showAddress) return link;

  return (
    <div>
      {link}
      <p>
        <small>Opens your email app. You can also write to {CONTACT_ADDRESS}.</small>
      </p>
    </div>
  );
}
