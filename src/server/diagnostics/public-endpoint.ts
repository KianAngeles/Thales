import "server-only";

import { createHash } from "node:crypto";
import { isIP } from "node:net";

const MAX_BUCKETS = 1_024;
const MAX_FINGERPRINTS = 512;
const TELEMETRY_WINDOW_MS = 60_000;
const TELEMETRY_DEDUPE_MS = 5 * 60_000;
const MAX_LOGS_PER_WINDOW = 20;

type Bucket = {
  count: number;
  windowStart: number;
};

type DiagnosticState = {
  buckets: Map<string, Bucket>;
  fingerprints: Map<string, number>;
  logWindows: Map<DiagnosticTelemetryScope, Bucket>;
};

export type DiagnosticTelemetryScope =
  | "client-error"
  | "csp-report"
  | "database-health";

const globalForDiagnostics = globalThis as typeof globalThis & {
  thalesDiagnosticState?: DiagnosticState;
};

const state =
  globalForDiagnostics.thalesDiagnosticState ??
  {
    buckets: new Map<string, Bucket>(),
    fingerprints: new Map<string, number>(),
    logWindows: new Map<DiagnosticTelemetryScope, Bucket>(),
  };

// Preserve Fast Refresh state created by an older module version while adding
// the per-scope budgets introduced here.
state.logWindows ??= new Map<DiagnosticTelemetryScope, Bucket>();

globalForDiagnostics.thalesDiagnosticState = state;

export type PublicEndpointLimit = {
  scope: string;
  limit: number;
  windowMs: number;
};

export const publicEndpointLimits = {
  clientError: { scope: "client-error", limit: 30, windowMs: 60_000 },
  cspReport: { scope: "csp-report", limit: 30, windowMs: 60_000 },
  databaseHealth: { scope: "database-health", limit: 30, windowMs: 60_000 },
} as const satisfies Record<string, PublicEndpointLimit>;

function evictOldest<K, V>(values: Map<K, V>, maximum: number) {
  while (values.size >= maximum) {
    const oldest = values.keys().next().value;

    if (oldest === undefined) {
      return;
    }

    values.delete(oldest);
  }
}

function trustedNetworkIdentity(request: Request) {
  if (process.env.VERCEL !== "1") {
    // Forwarded headers on a directly reachable deployment are caller chosen.
    // A shared per-instance bucket still prevents unlimited work without
    // trusting those values or letting callers rotate them.
    return "untrusted-network";
  }

  const candidate = request.headers.get("x-vercel-forwarded-for")?.trim();

  if (
    !candidate ||
    candidate.length > 64 ||
    candidate.includes(",") ||
    !isIP(candidate)
  ) {
    return "untrusted-network";
  }

  return candidate.toLowerCase();
}

function boundedKey(scope: string, identifier: string) {
  return createHash("sha256")
    .update("thales-public-endpoint-v1\0")
    .update(scope)
    .update("\0")
    .update(identifier)
    .digest("base64url");
}

export function checkPublicEndpointLimit(
  request: Request,
  rule: PublicEndpointLimit,
  now = Date.now(),
) {
  const key = boundedKey(rule.scope, trustedNetworkIdentity(request));
  const windowStart = Math.floor(now / rule.windowMs) * rule.windowMs;
  const existing = state.buckets.get(key);
  const bucket =
    existing?.windowStart === windowStart
      ? { ...existing, count: existing.count + 1 }
      : { count: 1, windowStart };

  if (!existing) {
    evictOldest(state.buckets, MAX_BUCKETS);
  } else {
    // Refresh insertion order so eviction prefers genuinely inactive clients.
    state.buckets.delete(key);
  }

  state.buckets.set(key, bucket);

  return {
    ok: bucket.count <= rule.limit,
    retryAfterSeconds: Math.max(
      1,
      Math.ceil((windowStart + rule.windowMs - now) / 1_000),
    ),
  };
}

export function rateLimitResponse(retryAfterSeconds: number) {
  return new Response(null, {
    status: 429,
    headers: {
      "cache-control": "no-store",
      "retry-after": String(retryAfterSeconds),
    },
  });
}

export function hasAllowedContentType(
  request: Request,
  allowedTypes: readonly string[],
) {
  const contentType = request.headers.get("content-type");

  if (!contentType) {
    return false;
  }

  const essence = contentType.split(";", 1)[0]?.trim().toLowerCase();
  return Boolean(essence && allowedTypes.includes(essence));
}

export type BoundedBodyResult =
  | { ok: true; text: string }
  | { ok: false; status: 400 | 413 };

/** Read a request incrementally and stop as soon as its byte budget is spent. */
export async function readBoundedTextBody(
  request: Request,
  maxBytes: number,
): Promise<BoundedBodyResult> {
  const contentLength = request.headers.get("content-length");

  if (contentLength !== null) {
    const declaredBytes = Number(contentLength);

    if (!Number.isSafeInteger(declaredBytes) || declaredBytes < 0) {
      return { ok: false, status: 400 };
    }

    if (declaredBytes > maxBytes) {
      return { ok: false, status: 413 };
    }
  }

  if (!request.body) {
    return { ok: true, text: "" };
  }

  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytesRead = 0;
  let text = "";

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) {
        text += decoder.decode();
        return { ok: true, text };
      }

      bytesRead += value.byteLength;

      if (bytesRead > maxBytes) {
        await reader.cancel();
        return { ok: false, status: 413 };
      }

      text += decoder.decode(value, { stream: true });
    }
  } catch {
    await reader.cancel().catch(() => undefined);
    return { ok: false, status: 400 };
  } finally {
    reader.releaseLock();
  }
}

/** Dedupe repeats and enforce a per-scope, per-instance production log budget. */
export function shouldEmitTelemetry(
  scope: DiagnosticTelemetryScope,
  fingerprint: string,
  now = Date.now(),
) {
  const key = boundedKey(`telemetry:${scope}`, fingerprint);
  const lastSeen = state.fingerprints.get(key);

  if (lastSeen !== undefined && now - lastSeen < TELEMETRY_DEDUPE_MS) {
    return false;
  }

  const logWindowStart =
    Math.floor(now / TELEMETRY_WINDOW_MS) * TELEMETRY_WINDOW_MS;
  const existingWindow = state.logWindows.get(scope);
  const logCount =
    existingWindow?.windowStart === logWindowStart ? existingWindow.count : 0;

  if (logCount >= MAX_LOGS_PER_WINDOW) {
    return false;
  }

  evictOldest(state.fingerprints, MAX_FINGERPRINTS);
  state.fingerprints.set(key, now);
  state.logWindows.set(scope, {
    count: logCount + 1,
    windowStart: logWindowStart,
  });
  return true;
}
