import "server-only";

import { isIP } from "node:net";

type TrustedClientIdentityOptions = {
  /** Injectable for deterministic tests; production trusts Vercel explicitly. */
  isVercel?: boolean;
};

/**
 * Returns a network identity only when the deployment guarantees the header.
 *
 * Generic forwarding headers are intentionally ignored. On a directly
 * reachable server a caller can choose them and rotate out of the limiter.
 * Vercel overwrites `x-vercel-forwarded-for`, and the `VERCEL=1` deployment
 * marker is controlled by the platform rather than by the request.
 */
export function getTrustedClientIdentity(
  requestHeaders: Headers,
  options: TrustedClientIdentityOptions = {},
) {
  const isVercel = options.isVercel ?? process.env.VERCEL === "1";

  if (!isVercel) {
    return null;
  }

  const candidate = requestHeaders.get("x-vercel-forwarded-for")?.trim();

  // A platform-provided address is a single IP. Reject lists and oversized or
  // malformed values rather than trying to guess which entry is trustworthy.
  if (!candidate || candidate.length > 64 || candidate.includes(",")) {
    return null;
  }

  return isIP(candidate) ? candidate.toLowerCase() : null;
}
