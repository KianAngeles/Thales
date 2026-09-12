import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  upsert: vi.fn(),
  findMany: vi.fn(),
  deleteMany: vi.fn(),
  logError: vi.fn(),
  logWarn: vi.fn(),
}));

vi.mock("@/src/lib/db/client", () => ({
  prisma: {
    rateLimitBucket: {
      upsert: mocks.upsert,
      findMany: mocks.findMany,
      deleteMany: mocks.deleteMany,
    },
  },
}));

vi.mock("@/src/lib/config/env", () => ({
  env: {
    databaseUrl: "postgresql://server-only-secret",
    rateLimitHmacKey: "test-rate-limit-secret",
  },
}));

vi.mock("@/src/lib/logger", () => ({
  createLogger: () => ({
    info: vi.fn(),
    error: mocks.logError,
    warn: mocks.logWarn,
  }),
}));

async function loadLimiter() {
  return import("@/src/server/guards/rate-limit");
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-09-09T12:00:00.000Z"));
  vi.resetModules();
  for (const mock of Object.values(mocks)) {
    mock.mockReset();
  }
  mocks.upsert.mockResolvedValue({ count: 1 });
  mocks.findMany.mockResolvedValue([]);
  mocks.deleteMany.mockResolvedValue({ count: 0 });
});

describe("rate-limit bucket cleanup", () => {
  it("is driven by ordinary limiter traffic and deletes one indexed batch", async () => {
    mocks.findMany.mockResolvedValue([{ id: "old-1" }, { id: "old-2" }]);
    mocks.deleteMany.mockResolvedValue({ count: 2 });
    const { checkRateLimit, rateLimits } = await loadLimiter();

    await checkRateLimit(rateLimits.chat, "user-1");
    await vi.waitFor(() => expect(mocks.deleteMany).toHaveBeenCalledOnce());

    expect(mocks.findMany).toHaveBeenCalledWith({
      where: { windowStart: { lt: new Date("2026-09-08T12:00:00.000Z") } },
      orderBy: { windowStart: "asc" },
      take: 500,
      select: { id: true },
    });
    expect(mocks.deleteMany).toHaveBeenCalledWith({
      where: { id: { in: ["old-1", "old-2"] } },
    });
  });

  it("starts at most one sweep per instance per hour", async () => {
    const { checkRateLimit, rateLimits } = await loadLimiter();

    await checkRateLimit(rateLimits.chat, "user-1");
    await vi.waitFor(() => expect(mocks.findMany).toHaveBeenCalledOnce());
    await checkRateLimit(rateLimits.upload, "user-2");
    expect(mocks.findMany).toHaveBeenCalledOnce();

    vi.setSystemTime(new Date("2026-09-09T13:00:00.001Z"));
    await checkRateLimit(rateLimits.signIn, "student@example.test");
    await vi.waitFor(() => expect(mocks.findMany).toHaveBeenCalledTimes(2));
  });

  it("keeps the guarded request fail-open and logs cleanup failures", async () => {
    mocks.findMany.mockRejectedValue(new Error("cleanup database unavailable"));
    const { checkRateLimit, rateLimits } = await loadLimiter();

    await expect(checkRateLimit(rateLimits.chat, "user-1")).resolves.toMatchObject({
      ok: true,
    });
    await vi.waitFor(() => expect(mocks.logWarn).toHaveBeenCalledOnce());
    expect(mocks.logWarn).toHaveBeenCalledWith(
      "expired bucket cleanup failed",
      { message: "cleanup database unavailable" },
    );
  });
});
