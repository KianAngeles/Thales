import { describe, expect, it } from "vitest";
import { getTrustedClientIdentity } from "@/src/server/security/client-identity";

describe("trusted client identity", () => {
  it("ignores forwarding headers outside an explicitly trusted deployment", () => {
    const requestHeaders = new Headers({
      "x-forwarded-for": "203.0.113.10",
      "x-real-ip": "203.0.113.11",
      "x-vercel-forwarded-for": "203.0.113.12",
    });

    expect(
      getTrustedClientIdentity(requestHeaders, { isVercel: false }),
    ).toBeNull();
  });

  it("uses only Vercel's protected single-IP header on Vercel", () => {
    const requestHeaders = new Headers({
      "x-forwarded-for": "198.51.100.99",
      "x-vercel-forwarded-for": "2001:DB8::1",
    });

    expect(
      getTrustedClientIdentity(requestHeaders, { isVercel: true }),
    ).toBe("2001:db8::1");
  });

  it("rejects malformed and chained values", () => {
    expect(
      getTrustedClientIdentity(
        new Headers({
          "x-vercel-forwarded-for": "203.0.113.1, 198.51.100.2",
        }),
        { isVercel: true },
      ),
    ).toBeNull();
    expect(
      getTrustedClientIdentity(
        new Headers({ "x-vercel-forwarded-for": "not-an-ip" }),
        { isVercel: true },
      ),
    ).toBeNull();
  });
});
