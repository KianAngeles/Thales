import { beforeEach, describe, expect, it, vi } from "vitest";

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
    mocks.queryRaw.mockReset();
    mocks.logError.mockReset();
  });

  it("returns a non-cacheable success response", async () => {
    mocks.queryRaw.mockResolvedValue([{ ok: 1 }]);

    const response = await GET();

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({ ok: true });
  });

  it("keeps database diagnostics out of the public failure response", async () => {
    const distinctiveError =
      "Prisma failed: password=hunter2 postgresql://student:s3cret@db.internal/thales";
    mocks.queryRaw.mockRejectedValue(new Error(distinctiveError));

    const response = await GET();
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
});
