import { prisma } from "@/src/lib/db/client";
import { createLogger } from "@/src/lib/logger";
import {
  checkPublicEndpointLimit,
  publicEndpointLimits,
  rateLimitResponse,
  shouldEmitTelemetry,
} from "@/src/server/diagnostics/public-endpoint";

const logger = createLogger("health.db");
const NO_STORE_HEADERS = { "cache-control": "no-store" };

function redactDiagnostic(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);

  return message
    .replace(
      /(postgres(?:ql)?:\/\/[^:\s/]+:)[^@\s]+@/gi,
      "$1[REDACTED]@",
    )
    .replace(
      /((?:password|token|secret|api[_-]?key)\s*[=:]\s*)[^\s,;]+/gi,
      "$1[REDACTED]",
    )
    .slice(0, 1_000);
}

export async function GET(request: Request) {
  const limit = checkPublicEndpointLimit(
    request,
    publicEndpointLimits.databaseHealth,
  );

  if (!limit.ok) {
    return rateLimitResponse(limit.retryAfterSeconds);
  }

  try {
    await prisma.$queryRaw`SELECT 1`;

    return Response.json({ ok: true }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    const incidentId = crypto.randomUUID();

    const errorName = error instanceof Error ? error.name : "UnknownError";
    const diagnostic = redactDiagnostic(error);

    if (shouldEmitTelemetry(JSON.stringify({ errorName, diagnostic }))) {
      logger.error("Database health check failed", {
        incidentId,
        errorName,
        diagnostic,
      });
    }

    return Response.json(
      { ok: false, error: "Database unavailable." },
      {
        status: 500,
        headers: {
          ...NO_STORE_HEADERS,
          "x-incident-id": incidentId,
        },
      },
    );
  }
}
