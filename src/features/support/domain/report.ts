import { CONTACT_ADDRESS } from "@/src/features/support/domain/report-link";

// The limits and words of a problem report, shared by the form and the server.

export const MIN_REPORT_LENGTH = 10;
export const MAX_REPORT_LENGTH = 2_000;

export const REPORT_NOTE = "Sent to Kian with this page, the time and your email address.";
export const REPORT_SENT = "Sent. Thanks, Kian will look at it.";
export const REPORT_NOT_SENT = "Could not send your report. Try again in a moment.";
export const TOO_MANY_REPORTS = `You've sent 5 reports this hour. Try again later, or write to ${CONTACT_ADDRESS}.`;

export type SendReportInput = { text: string; path: string; reference?: string; messageId?: string };
export type SendReportResult = { ok: true } | { ok: false; message: string };

/** What is measured and saved. A line break is one character, as in a text box. */
export function cleanReportText(text: string) {
  // A database can't keep a null character.
  return text.replace(/\r\n?/g, "\n").replaceAll("\0", "").trim();
}

/** What is wrong with the length, or null. Counted as a text box's `maxLength` counts. */
export function reportTextProblem(text: string): string | null {
  const { length } = cleanReportText(text);

  if (length < MIN_REPORT_LENGTH) return `Write at least ${MIN_REPORT_LENGTH} characters.`;
  if (length > MAX_REPORT_LENGTH) return `Write at most ${MAX_REPORT_LENGTH.toLocaleString("en-US")} characters.`;
  return null;
}
