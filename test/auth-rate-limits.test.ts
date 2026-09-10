import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ checkRateLimit: vi.fn() }));

vi.mock("@/src/server/guards/rate-limit", () => ({
  rateLimits: {
    signIn: { scope: "signin", limit: 10, windowMs: 300_000 },
    signInNetwork: {
      scope: "signin-network",
      limit: 30,
      windowMs: 300_000,
    },
    signUp: { scope: "signup", limit: 5, windowMs: 3_600_000 },
    signUpNetwork: {
      scope: "signup-network",
      limit: 15,
      windowMs: 3_600_000,
    },
  },
  checkRateLimit: mocks.checkRateLimit,
}));

import { checkAuthRateLimits } from "@/src/features/auth/server/rate-limits";

describe("authentication rate limits", () => {
  beforeEach(() => {
    vi.stubEnv("VERCEL", "1");
    mocks.checkRateLimit.mockReset();
    mocks.checkRateLimit.mockResolvedValue({ ok: true });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("charges one network bucket when an attacker rotates submitted emails", async () => {
    const requestHeaders = new Headers({
      "x-vercel-forwarded-for": "203.0.113.25",
    });

    await checkAuthRateLimits({
      mode: "login",
      email: "first@example.com",
      requestHeaders,
    });
    await checkAuthRateLimits({
      mode: "login",
      email: "second@example.com",
      requestHeaders,
    });

    const networkCalls = mocks.checkRateLimit.mock.calls.filter(
      ([rule]) => rule.scope === "signin-network",
    );
    expect(networkCalls).toHaveLength(2);
    expect(networkCalls.map(([, identifier]) => identifier)).toEqual([
      "203.0.113.25",
      "203.0.113.25",
    ]);
  });

  it("blocks when either the account or trusted-network bucket is exhausted", async () => {
    mocks.checkRateLimit.mockImplementation(async (rule) => ({
      ok: rule.scope !== "signup-network",
    }));

    await expect(
      checkAuthRateLimits({
        mode: "signup",
        email: "student@example.com",
        requestHeaders: new Headers({
          "x-vercel-forwarded-for": "198.51.100.7",
        }),
      }),
    ).resolves.toBe(false);
  });
});
