import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  logError: vi.fn(),
  logWarn: vi.fn(),
}));

vi.mock("@/src/lib/logger", () => ({
  createLogger: () => ({
    info: vi.fn(),
    warn: mocks.logWarn,
    error: mocks.logError,
  }),
}));

import { POST as reportClientError } from "@/app/api/errors/client/route";
import { POST as reportCspViolation } from "@/app/api/csp-report/route";
import {
  checkPublicEndpointLimit,
  readBoundedTextBody,
  shouldEmitTelemetry,
} from "@/src/server/diagnostics/public-endpoint";

function streamingRequest({
  url,
  chunks,
  headers,
  onCancel,
}: {
  url: string;
  chunks: string[];
  headers?: HeadersInit;
  onCancel?: () => void;
}) {
  const encoder = new TextEncoder();
  let index = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = chunks[index];

      if (chunk === undefined) {
        controller.close();
        return;
      }

      index += 1;
      controller.enqueue(encoder.encode(chunk));
    },
    cancel: onCancel,
  });

  return new Request(url, {
    method: "POST",
    headers,
    body,
    duplex: "half",
  } as RequestInit & { duplex: "half" });
}

function clientErrorRequest(input: {
  correlationId: string;
  digest?: string | null;
  path: string;
}) {
  return new Request("https://thales.test/api/errors/client", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-vercel-forwarded-for": "203.0.113.44",
    },
    body: JSON.stringify({
      boundary: "app",
      correlationId: input.correlationId,
      digest: input.digest ?? null,
      path: input.path,
    }),
  });
}

describe("public diagnostic endpoints", () => {
  beforeEach(() => {
    vi.stubEnv("VERCEL", "1");
    mocks.logError.mockReset();
    mocks.logWarn.mockReset();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("stops an oversized chunked body with no Content-Length", async () => {
    const cancelled = vi.fn();
    const request = streamingRequest({
      url: "https://thales.test/api/errors/client",
      chunks: ["x".repeat(1_500), "x".repeat(1_500), "never-read"],
      headers: {
        "content-type": "application/json",
        "x-vercel-forwarded-for": "203.0.113.41",
      },
      onCancel: cancelled,
    });

    const response = await reportClientError(request);

    expect(request.headers.has("content-length")).toBe(false);
    expect(response.status).toBe(413);
    expect(cancelled).toHaveBeenCalledOnce();
    expect(mocks.logError).not.toHaveBeenCalled();
  });

  it("rejects missing content types before reading the stream", async () => {
    const request = streamingRequest({
      url: "https://thales.test/api/errors/client",
      chunks: ["should-not-be-read"],
      headers: { "x-vercel-forwarded-for": "203.0.113.42" },
    });

    const response = await reportClientError(request);

    expect(response.status).toBe(415);
    expect(request.bodyUsed).toBe(false);
  });

  it("does not trust a small declared length when the stream is larger", async () => {
    const request = streamingRequest({
      url: "https://thales.test/bounded-body",
      chunks: ["1234", "5678"],
      headers: { "content-length": "2" },
    });

    await expect(readBoundedTextBody(request, 5)).resolves.toEqual({
      ok: false,
      status: 413,
    });
  });

  it("accepts and deduplicates a normal browser CSP report", async () => {
    const payload = JSON.stringify({
      "csp-report": {
        "document-uri": "https://thales.test/dashboard?private=yes",
        "effective-directive": "script-src-elem",
        "violated-directive": "script-src 'nonce-example'",
        "blocked-uri": "https://cdn.example.test/script.js?token=secret",
        "source-file": "https://thales.test/app.js?build=one",
        "line-number": 42,
      },
    });
    const makeRequest = () =>
      new Request("https://thales.test/api/csp-report", {
        method: "POST",
        headers: {
          "content-type": "application/csp-report",
          "x-vercel-forwarded-for": "203.0.113.43",
        },
        body: payload,
      });

    expect((await reportCspViolation(makeRequest())).status).toBe(204);
    expect((await reportCspViolation(makeRequest())).status).toBe(204);
    expect(mocks.logWarn).toHaveBeenCalledOnce();
    expect(mocks.logWarn).toHaveBeenCalledWith(
      "Browser CSP violation reported",
      expect.objectContaining({
        blockedUrl: "https://cdn.example.test/script.js",
        documentUrl: "https://thales.test/dashboard",
      }),
    );
  });

  it("uses the correlation ID to distinguish client errors without a digest", async () => {
    const path = `/diagnostic-${crypto.randomUUID()}`;

    expect(
      (await reportClientError(
        clientErrorRequest({ correlationId: "first", path }),
      )).status,
    ).toBe(204);
    expect(
      (await reportClientError(
        clientErrorRequest({ correlationId: "second", path }),
      )).status,
    ).toBe(204);

    expect(mocks.logError).toHaveBeenCalledTimes(2);
  });

  it("keeps operational telemetry capacity when CSP logging is exhausted", () => {
    const now = Date.UTC(2040, 0, 1);
    const nonce = crypto.randomUUID();

    for (let report = 0; report < 20; report += 1) {
      expect(
        shouldEmitTelemetry("csp-report", `${nonce}:csp:${report}`, now),
      ).toBe(true);
    }

    expect(shouldEmitTelemetry("csp-report", `${nonce}:overflow`, now)).toBe(
      false,
    );
    expect(
      shouldEmitTelemetry("database-health", `${nonce}:database`, now),
    ).toBe(true);
  });

  it("uses one bounded bucket when spoofed forwarding values rotate", () => {
    vi.stubEnv("VERCEL", "");
    const rule = {
      scope: `spoof-test-${crypto.randomUUID()}`,
      limit: 1,
      windowMs: 60_000,
    };
    const first = new Request("https://thales.test/api/csp-report", {
      headers: { "x-forwarded-for": "203.0.113.100" },
    });
    const second = new Request("https://thales.test/api/csp-report", {
      headers: { "x-forwarded-for": "198.51.100.100" },
    });

    expect(checkPublicEndpointLimit(first, rule, 1).ok).toBe(true);
    expect(checkPublicEndpointLimit(second, rule, 1).ok).toBe(false);
  });
});
