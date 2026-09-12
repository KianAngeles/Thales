import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  upsert: vi.fn(),
  findMany: vi.fn(),
}));

vi.mock("@/src/lib/db/client", () => ({
  prisma: {
    rateLimitBucket: {
      upsert: mocks.upsert,
      findMany: mocks.findMany,
      deleteMany: vi.fn(),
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
  createLogger: () => ({ error: vi.fn(), warn: vi.fn() }),
}));

import { checkRateLimit, rateLimits } from "@/src/server/guards/rate-limit";

describe("rate-limit bucket keys", () => {
  beforeEach(() => {
    mocks.upsert.mockReset();
    mocks.findMany.mockReset();
    mocks.upsert.mockResolvedValue({ count: 1 });
    mocks.findMany.mockResolvedValue([]);
  });

  it("stores stable bounded HMACs instead of raw account identifiers", async () => {
    const email = "student@example.com";

    await checkRateLimit(rateLimits.signIn, email);
    await checkRateLimit(rateLimits.signIn, email);
    await checkRateLimit(rateLimits.signIn, "someone-else@example.com");

    const keys = mocks.upsert.mock.calls.map(
      ([call]) => call.create.key as string,
    );
    expect(keys[0]).toBe(keys[1]);
    expect(keys[2]).not.toBe(keys[0]);
    expect(keys[0]).toMatch(/^signin:[A-Za-z0-9_-]{43}$/);
    expect(keys[0]).not.toContain(email);
    expect(keys[0].length).toBeLessThan(64);
  });

  it("allows a classroom-sized signup wave on a shared network", () => {
    expect(rateLimits.signUpNetwork.limit).toBeGreaterThanOrEqual(100);
    expect(rateLimits.signUpNetwork.windowMs).toBe(10 * 60_000);
  });
});
