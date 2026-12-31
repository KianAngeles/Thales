import "server-only";

import type { ProblemReport } from "@prisma/client";
import { z } from "zod";
import { formatTime } from "@/src/features/support/domain/report-link";
import { env } from "@/src/lib/config/env";
import { createLogger } from "@/src/lib/logger";

// Emails a saved report to the owner through Cloudflare. Only a status, codes
// and an error's name are ever logged: Cloudflare's words can hold an address,
// and a failed request's own message can hold the account id.

const log = createLogger("support.email");

const TIMEOUT_MS = 10_000;
const SUBJECT_LENGTH = 60;

const answerSchema = z.object({
  success: z.boolean(),
  errors: z.array(z.object({ code: z.number() })).catch([]),
  result: z.object({
    permanent_bounces: z.array(z.unknown()).catch([]),
    // Not always there.
    suppressed_recipients: z.array(z.unknown()).catch([]),
  }).nullable().catch(null),
});

/** The first characters on one line, never half of an emoji. */
function subjectFrom(text: string) {
  const line = text.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ");
  let subject = "";

  for (const { segment } of new Intl.Segmenter().segment(line)) {
    if (subject.length + segment.length > SUBJECT_LENGTH) break;
    subject += segment;
  }
  return subject;
}

function readAnswer(body: string) {
  try {
    return answerSchema.safeParse(JSON.parse(body)).data;
  } catch {
    return undefined;
  }
}

/** Never throws. Without all four settings nothing is sent: the report is saved anyway. */
export async function sendReportEmail(report: ProblemReport, student: { email: string; timeZone: string | null }) {
  const { cloudflareAccountId, cloudflareEmailToken, reportFromEmail, reportToEmail } = env;
  if (!cloudflareAccountId || !cloudflareEmailToken || !reportFromEmail || !reportToEmail) return;

  try {
    const response = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cloudflareAccountId)}/email/sending/send`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${cloudflareEmailToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: reportFromEmail,
          to: reportToEmail,
          reply_to: student.email,
          subject: `Thales report: ${subjectFrom(report.text)}`,
          text: [
            report.text,
            "",
            "---",
            `Page: ${report.path}`,
            `Time: ${formatTime(report.createdAt, student.timeZone)}`,
            `From: ${student.email}`,
            ...(report.reference ? [`Reference: ${report.reference}`] : []),
            ...(report.messageId ? [`Reply: ${report.messageId}`] : []),
          ].join("\n"),
        }),
        // The token goes nowhere else.
        redirect: "manual",
        // Covers reading the answer too.
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    );
    const answer = readAnswer(await response.text());
    // A 200 can still say that the address refused it, or that Cloudflare dropped it.
    const undelivered = Boolean(answer?.result?.permanent_bounces.length || answer?.result?.suppressed_recipients.length);

    if (!response.ok || !answer?.success || undelivered) {
      log.error(undelivered ? "a report email bounced or was dropped" : "Cloudflare did not send a report email", {
        status: response.status,
        codes: answer?.errors.map(({ code }) => code) ?? [],
      });
    }
  } catch (error) {
    log.error("could not reach Cloudflare to email a report", { error: error instanceof Error ? error.name : "unknown" });
  }
}
