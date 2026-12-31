import { NextResponse, type NextRequest } from "next/server";
import { REPORT_NOT_SENT, type SendReportResult } from "@/src/features/support/domain/report";
import { submitReport } from "@/src/features/support/server/submit-report";
import { hasAllowedContentType, readBoundedTextBody } from "@/src/server/diagnostics/public-endpoint";
import { requireApiUser } from "@/src/server/guards/require-api-user";

/** Room for 2,000 characters written as \uXXXX, six bytes each, and the rest. */
const MAX_BYTES = 32 * 1024;

/**
 * Takes a problem report. A route and not a server action: Next runs a page's
 * actions one at a time, so a report would wait for an AI job to end.
 */
export async function POST(request: NextRequest) {
  const auth = await requireApiUser(request, { mode: "json" });
  if (!auth.ok) return auth.response;
  const json = (result: SendReportResult, status: number, headers: Record<string, string> = {}) =>
    auth.finalizeResponse(NextResponse.json(result, { status, headers: { "cache-control": "no-store, private", ...headers } }));
  const refuse = (status: number) => json({ ok: false, message: REPORT_NOT_SENT }, status);

  // Another website's page can't send this type without permission it never gets.
  if (!hasAllowedContentType(request, ["application/json"])) return refuse(415);

  const body = await readBoundedTextBody(request, MAX_BYTES);
  if (!body.ok) return refuse(body.status);

  let input: unknown;
  try {
    input = JSON.parse(body.text);
  } catch {
    return refuse(400);
  }

  const { status, result, retryAfter } = await submitReport(auth.appUser, input);
  return json(result, status, retryAfter ? { "retry-after": String(retryAfter) } : {});
}
