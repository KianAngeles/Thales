import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queryRaw: vi.fn(),
  logError: vi.fn(),
}));

vi.mock("@/src/lib/db/client", () => ({
  prisma: { $queryRaw: mocks.queryRaw },
}));

vi.mock("@/src/lib/logger", () => ({
  createLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: mocks.logError,
  }),
}));

import { GET } from "@/app/api/health/db/route";

describe("database health route", () => {
  beforeEach(() => {
    vi.stubEnv("VERCEL", "1");
    mocks.queryRaw.mockReset();
    mocks.logError.mockReset();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  function healthRequest(ip: string) {
    return new Request("https://thales.test/api/health/db", {
      headers: { "x-vercel-forwarded-for": ip },
    });
  }

  it("returns a non-cacheable success response", async () => {
    mocks.queryRaw.mockResolvedValue([{ ok: 1 }]);

    const response = await GET(healthRequest("203.0.113.1"));

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({ ok: true });
  });

  it("keeps database diagnostics out of the public failure response", async () => {
    const distinctiveError =
      "Prisma failed: password=hunter2 postgresql://student:s3cret@db.internal/thales";
    mocks.queryRaw.mockRejectedValue(new Error(distinctiveError));

    const response = await GET(healthRequest("203.0.113.2"));
    const body = await response.text();

    expect(response.status).toBe(500);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-incident-id")).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(JSON.parse(body)).toEqual({
      ok: false,
      error: "Database unavailable.",
    });
    expect(body).not.toContain(distinctiveError);
    expect(body).not.toContain("hunter2");
    expect(body).not.toContain("s3cret");

    expect(mocks.logError).toHaveBeenCalledWith(
      "Database health check failed",
      expect.objectContaining({
        incidentId: response.headers.get("x-incident-id"),
        errorName: "Error",
        diagnostic:
          "Prisma failed: password=[REDACTED] postgresql://student:[REDACTED]@db.internal/thales",
      }),
    );
  });

  it("omits an incident ID when a duplicate failure is not logged", async () => {
    const error = new Error(`persistent outage ${crypto.randomUUID()}`);
    mocks.queryRaw.mockRejectedValue(error);

    const first = await GET(healthRequest("203.0.113.4"));
    const second = await GET(healthRequest("203.0.113.4"));

    expect(first.headers.get("x-incident-id")).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(second.headers.get("x-incident-id")).toBeNull();
    expect(mocks.logError).toHaveBeenCalledOnce();
    expect(mocks.logError).toHaveBeenCalledWith(
      "Database health check failed",
      expect.objectContaining({
        incidentId: first.headers.get("x-incident-id"),
      }),
    );
  });

  it("stops exhausted clients before another database probe", async () => {
    mocks.queryRaw.mockResolvedValue([{ ok: 1 }]);
    const request = healthRequest("203.0.113.3");
    let response = new Response();

    for (let attempt = 0; attempt < 31; attempt += 1) {
      response = await GET(request);
    }

    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toMatch(/^\d+$/);
    expect(mocks.queryRaw).toHaveBeenCalledTimes(30);
  });
});
