import "server-only";

import { after } from "next/server";
import { z } from "zod";
import {
  REPORT_NOT_SENT,
  TOO_MANY_REPORTS,
  cleanReportText,
  reportTextProblem,
  type SendReportResult,
} from "@/src/features/support/domain/report";
import { withoutQuery } from "@/src/features/support/domain/report-link";
import { saveReport, sweepOldReportsLater } from "@/src/features/support/server/reports";
import { sendReportEmail } from "@/src/features/support/server/send-report-email";
import { createLogger } from "@/src/lib/logger";
import { checkRateLimit, rateLimits, retryAfterSeconds } from "@/src/server/guards/rate-limit";

// Saves a problem report, then emails it once the student has the answer. What
// the browser sends is never trusted, and errors are logged without their text:
// it can hold the student's words.

const log = createLogger("support.report");

const MAX_PATH_LENGTH = 500;
const ONE_LINE = /^[^\p{Cc}\p{Zl}\p{Zp}]*$/u;

// `toWellFormed` because a cut can leave half an emoji, which can't be saved as it is.
const words = z.string().transform((value) => value.toWellFormed());
const id = words.pipe(z.string().max(100).regex(ONE_LINE)).optional();
const reportSchema = z.object({
  text: words,
  path: z.string()
    .transform((path) => withoutQuery(path).slice(0, MAX_PATH_LENGTH).toWellFormed())
    .pipe(z.string().startsWith("/").regex(ONE_LINE)),
  reference: id,
  messageId: id,
});

type Answer = { status: 200 | 400 | 429 | 500; result: SendReportResult; retryAfter?: number };

const refused = (status: 400 | 429 | 500, message: string, retryAfter?: number): Answer =>
  ({ status, result: { ok: false, message }, retryAfter });

/** Whoever calls this has checked that the student may use Thales. */
export async function submitReport(
  user: { id: string; email: string; timeZone: string | null },
  input: unknown,
): Promise<Answer> {
  const parsed = reportSchema.safeParse(input);
  if (!parsed.success) return refused(400, REPORT_NOT_SENT);

  const { text, path, reference, messageId } = parsed.data;
  const problem = reportTextProblem(text);
  if (problem) return refused(400, problem);

  const limit = await checkRateLimit(rateLimits.problemReport, user.id);
  if (!limit.ok) return refused(429, TOO_MANY_REPORTS, retryAfterSeconds(limit));

  let report;
  try {
    report = await saveReport({
      userId: user.id,
      text: cleanReportText(text),
      path,
      reference: reference || null,
      messageId: messageId || null,
    });
  } catch {
    log.error("could not save a report");
    return refused(500, REPORT_NOT_SENT);
  }

  after(() => sendReportEmail(report, user));
  sweepOldReportsLater();
  return { status: 200, result: { ok: true } };
}
