import { createLogger } from "@/src/lib/logger";
import {
  checkPublicEndpointLimit,
  hasAllowedContentType,
  publicEndpointLimits,
  rateLimitResponse,
  readBoundedTextBody,
  shouldEmitTelemetry,
} from "@/src/server/diagnostics/public-endpoint";

const maxReportBytes = 2_048;
const allowedBoundaries = new Set(["app", "workspace", "global"]);
const logger = createLogger("route-boundary");

function safeString(value: unknown, maxLength: number) {
  return typeof value === "string" && value.length <= maxLength ? value : null;
}

export async function POST(request: Request) {
  const limit = checkPublicEndpointLimit(
    request,
    publicEndpointLimits.clientError,
  );

  if (!limit.ok) {
    return rateLimitResponse(limit.retryAfterSeconds);
  }

  if (!hasAllowedContentType(request, ["application/json"])) {
    return new Response(null, { status: 415 });
  }

  const bodyResult = await readBoundedTextBody(request, maxReportBytes);

  if (!bodyResult.ok) {
    return new Response(null, { status: bodyResult.status });
  }

  let body: Record<string, unknown>;

  try {
    body = JSON.parse(bodyResult.text) as Record<string, unknown>;
  } catch {
    return new Response(null, { status: 400 });
  }
  const boundary = safeString(body.boundary, 20);
  const correlationId = safeString(body.correlationId, 100);
  const digest = body.digest === null ? null : safeString(body.digest, 100);
  const path = safeString(body.path, 500);

  if (
    !boundary ||
    !allowedBoundaries.has(boundary) ||
    !correlationId ||
    !path?.startsWith("/")
  ) {
    return new Response(null, { status: 400 });
  }

  if (
    shouldEmitTelemetry(
      "client-error",
      JSON.stringify({ boundary, errorId: digest ?? correlationId, path }),
    )
  ) {
    logger.error("Client route boundary reported", {
      boundary,
      correlationId,
      digest,
      path,
    });
  }

  return new Response(null, { status: 204 });
}
