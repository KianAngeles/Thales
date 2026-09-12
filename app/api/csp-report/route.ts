import { createLogger } from "@/src/lib/logger";
import {
  checkPublicEndpointLimit,
  hasAllowedContentType,
  publicEndpointLimits,
  rateLimitResponse,
  readBoundedTextBody,
  shouldEmitTelemetry,
} from "@/src/server/diagnostics/public-endpoint";

const maxReportBytes = 16_384;
const logger = createLogger("csp-violation");

function safeText(value: unknown, maxLength: number) {
  return typeof value === "string" && value.length <= maxLength ? value : null;
}

function urlWithoutQuery(value: unknown) {
  const text = safeText(value, 2_000);

  if (!text || text === "inline" || text === "eval") {
    return text;
  }

  try {
    const url = new URL(text);
    return `${url.origin}${url.pathname}`;
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  const limit = checkPublicEndpointLimit(
    request,
    publicEndpointLimits.cspReport,
  );

  if (!limit.ok) {
    return rateLimitResponse(limit.retryAfterSeconds);
  }

  if (
    !hasAllowedContentType(request, ["application/csp-report", "application/json"])
  ) {
    return new Response(null, { status: 415 });
  }

  const bodyResult = await readBoundedTextBody(request, maxReportBytes);

  if (!bodyResult.ok) {
    return new Response(null, { status: bodyResult.status });
  }

  let envelope: Record<string, unknown>;

  try {
    envelope = JSON.parse(bodyResult.text) as Record<string, unknown>;
  } catch {
    return new Response(null, { status: 400 });
  }

  const rawReport = envelope["csp-report"] ?? envelope;

  if (!rawReport || typeof rawReport !== "object" || Array.isArray(rawReport)) {
    return new Response(null, { status: 400 });
  }

  const report = rawReport as Record<string, unknown>;
  const effectiveDirective = safeText(
    report["effective-directive"] ?? report.effectiveDirective,
    100,
  );

  if (!effectiveDirective) {
    return new Response(null, { status: 400 });
  }

  // Do not log the browser's original-policy or script-sample fields. They can
  // contain page content. URLs are stripped of query strings and fragments.
  const context = {
    effectiveDirective,
    violatedDirective: safeText(
      report["violated-directive"] ?? report.violatedDirective,
      200,
    ),
    blockedUrl: urlWithoutQuery(report["blocked-uri"] ?? report.blockedURL),
    documentUrl: urlWithoutQuery(report["document-uri"] ?? report.documentURL),
    sourceFile: urlWithoutQuery(report["source-file"] ?? report.sourceFile),
    lineNumber:
      typeof report["line-number"] === "number" ? report["line-number"] : null,
  };

  if (shouldEmitTelemetry("csp-report", JSON.stringify(context))) {
    logger.warn("Browser CSP violation reported", context);
  }

  return new Response(null, { status: 204 });
}
