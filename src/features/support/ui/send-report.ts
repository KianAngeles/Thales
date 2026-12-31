import { agreeFirstMessage } from "@/src/features/auth/domain/notices";
import { cleanReportText, type SendReportInput, type SendReportResult } from "@/src/features/support/domain/report";
import { CONTACT_ADDRESS } from "@/src/features/support/domain/report-link";

const TIMEOUT_MS = 15_000;

const LOST = "The connection was lost, so we can't tell if your report was sent. Your words are still here, so you can send them again.";
const SIGNED_OUT = "You're signed out. Copy your words, sign in, and send them again.";
const NOT_AGREED = "The terms have changed. Copy your words, reload this page to agree, and send them again.";
const NO_ACCESS = `Your account can't use Thales right now. Copy your words and email them to ${CONTACT_ADDRESS}.`;

const failed = (message: string): SendReportResult => ({ ok: false, message });

/** Never throws, and always answers within 15 seconds. */
export async function sendReport(input: SendReportInput): Promise<SendReportResult> {
  try {
    const response = await fetch("/api/reports", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...input, text: cleanReportText(input.text) }),
      // Covers reading the answer too.
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const answer = (await response.json()) as { ok?: unknown; message?: unknown } | null;

    // The server's own words here don't say what happens to the report.
    if (response.status === 401) return failed(SIGNED_OUT);
    if (response.status === 403) return failed(answer?.message === agreeFirstMessage ? NOT_AGREED : NO_ACCESS);
    if (response.ok && answer?.ok === true) return { ok: true };
    return failed(typeof answer?.message === "string" ? answer.message : LOST);
  } catch {
    // It may have been saved before the connection went.
    return failed(LOST);
  }
}
