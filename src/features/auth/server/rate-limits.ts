import "server-only";

import { headers } from "next/headers";
import {
  checkRateLimit,
  rateLimits,
} from "@/src/server/guards/rate-limit";
import { getTrustedClientIdentity } from "@/src/server/security/client-identity";

type AuthRateLimitMode = "login" | "signup";

export async function checkAuthRateLimits({
  mode,
  email,
  requestHeaders,
}: {
  mode: AuthRateLimitMode;
  email: string;
  /** Supplied only by tests; actions use the current request headers. */
  requestHeaders?: Headers;
}) {
  const accountRule = mode === "login" ? rateLimits.signIn : rateLimits.signUp;
  const networkRule =
    mode === "login" ? rateLimits.signInNetwork : rateLimits.signUpNetwork;
  const currentHeaders = requestHeaders ?? (await headers());
  const networkIdentity = getTrustedClientIdentity(currentHeaders);
  const checks = [checkRateLimit(accountRule, email)];

  if (networkIdentity) {
    checks.push(checkRateLimit(networkRule, networkIdentity));
  }

  // Spend both attempts together. Returning early after the account check
  // would let a rotating-email attack avoid the network bucket.
  const results = await Promise.all(checks);
  return results.every((result) => result.ok);
}
