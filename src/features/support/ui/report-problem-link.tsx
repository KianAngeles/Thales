"use client";

import { useContext, type MouseEvent } from "react";
import { PLAIN_REPORT_LINK, reportLink } from "@/src/features/support/domain/report-link";
import { CopyAddress } from "@/src/features/support/ui/copy-address";
import { ReportFormContext, type ReportAbout } from "@/src/features/support/ui/report-form-context";

/**
 * In the app, for a signed-in student, a button that opens the report form.
 * Anywhere else an email link, with the address to copy: the global error page
 * has no router, no context and no styles but its own.
 */
export function ReportProblemLink({
  label = "Report a problem",
  reference,
  messageId,
  role,
  className,
  address,
}: ReportAbout & {
  label?: "Report a problem" | "Report";
  role?: "menuitem";
  className?: string;
  /** The looks of what only a visitor sees: all of it, the address's line, and its button. */
  address?: { box?: string; line?: string; copy?: string };
}) {
  const openForm = useContext(ReportFormContext);

  if (openForm) {
    return (
      <button
        type="button"
        role={role}
        aria-haspopup="dialog"
        className={className}
        onClick={(event) => {
          // Safari doesn't focus a pressed button, and the form gives the focus back to what had it.
          event.currentTarget.focus();
          openForm({ reference, messageId });
        }}
      >
        {label}
      </button>
    );
  }

  // Set during the click, so the browser follows where the student is now.
  function fillIn(event: MouseEvent<HTMLAnchorElement>) {
    event.currentTarget.href = reportLink({
      path: window.location.pathname,
      time: new Date(),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      reference,
      messageId,
    });
  }

  return (
    <div className={address?.box}>
      <a href={PLAIN_REPORT_LINK} onClick={fillIn} role={role} className={className}>
        {label}
      </a>{" "}
      <CopyAddress className={address?.line} buttonClassName={address?.copy} />
    </div>
  );
}
