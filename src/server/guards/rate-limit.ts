import "server-only";

import { createHmac } from "node:crypto";
import { prisma } from "@/src/lib/db/client";
import { env } from "@/src/lib/config/env";
import { createLogger } from "@/src/lib/logger";

// HTTP rate limiting, which the app had none of.
//
// The daily credit allowance in `features/usage` caps what AI work costs, and
// it is good at that. It is not a rate limit: it meters spend, not frequency,
// and the two requests that most need limiting spend no credits at all.
// Signing in is free and is exactly what a password guesser hammers;
// `/api/export` is free and runs ten unbounded queries over a user's entire
// library on every call.
//
// Fixed windows, counted in Postgres. Not in-memory, because a serverless
// instance's memory is per-instance and resets on deploy, which makes an
// in-memory limiter a suggestion rather than a limit. Not in `proxy.ts`
// either: the proxy would have to reach Prisma to do it, and its matcher
// deliberately excludes `/api`, where most of what needs limiting lives.
//
// The write is a single upsert, for the same reason `UsagePeriod` uses a
// single conditional UPDATE — no session on Supabase's transaction pooler
// outlives a statement, so advisory locks and interactive transactions are
// both unsafe there.

const log = createLogger("rateLimit");

export type RateLimitRule = {
  /** What is being limited, e.g. "signin". Prefixes the key. */
  scope: string;
  /** Requests allowed per window. */
  limit: number;
  windowMs: number;
};

/**
 * The limits in force, named rather than passed around as numbers so the
 * policy is readable in one place.
 *
 * Chosen to be invisible to a person and obstructive to a script. A student
 * signing in mistypes a password two or three times, not ten; nobody exports
 * their library five times in a minute.
 */
export const rateLimits = {
  signIn: { scope: "signin", limit: 10, windowMs: 5 * 60_000 },
  signInNetwork: {
    scope: "signin-network",
    limit: 30,
    windowMs: 5 * 60_000,
  },
  signUp: { scope: "signup", limit: 5, windowMs: 60 * 60_000 },
  signUpNetwork: {
    scope: "signup-network",
    limit: 15,
    windowMs: 60 * 60_000,
  },
  export: { scope: "export", limit: 5, windowMs: 60 * 60_000 },
  chat: { scope: "chat", limit: 30, windowMs: 60_000 },
  upload: { scope: "upload", limit: 20, windowMs: 10 * 60_000 },
} as const satisfies Record<string, RateLimitRule>;

export type RateLimitResult = {
  ok: boolean;
  /** Requests left in this window; 0 once the limit is reached. */
  remaining: number;
  /** When the current window ends, for a Retry-After header. */
  resetAt: Date;
};

function windowStartFor(now: Date, windowMs: number) {
  return new Date(Math.floor(now.getTime() / windowMs) * windowMs);
}

function bucketKeyFor(rule: RateLimitRule, identifier: string) {
  // The explicit key is recommended so the limiter secret can rotate without
  // touching another credential. Existing deployments remain protected by a
  // domain-separated derivation from a stable server-only secret.
  const secret =
    env.rateLimitHmacKey ?? env.supabaseServiceRoleKey ?? env.databaseUrl;
  const digest = createHmac("sha256", secret)
    .update("thales-rate-limit-v1\0")
    .update(rule.scope)
    .update("\0")
    .update(identifier)
    .digest("base64url");

  return `${rule.scope}:${digest}`;
}

/**
 * Count one request against a rule and say whether it may proceed.
 *
 * The caller chooses a server-controlled dimension: an authenticated user id,
 * a validated account email, or an address from a trusted network header.
 * Never accept an arbitrary client-selected bucket name or the limit is
 * opt-out.
 *
 * Fails **open**. If the database is unreachable the request is allowed and
 * the failure is logged, because a rate limiter that takes the whole app down
 * with it has caused more harm than the abuse it was guarding against. That is
 * the right trade here specifically: nothing behind these limits is
 * destructive, and each one is a second line of defence behind an
 * authorization check that has already run.
 */
export async function checkRateLimit(
  rule: RateLimitRule,
  identifier: string,
): Promise<RateLimitResult> {
  const now = new Date();
  const windowStart = windowStartFor(now, rule.windowMs);
  const resetAt = new Date(windowStart.getTime() + rule.windowMs);
  const key = bucketKeyFor(rule, identifier);

  try {
    const bucket = await prisma.rateLimitBucket.upsert({
      where: { key_windowStart: { key, windowStart } },
      create: { key, windowStart, count: 1 },
      update: { count: { increment: 1 } },
      select: { count: true },
    });

    return {
      ok: bucket.count <= rule.limit,
      remaining: Math.max(0, rule.limit - bucket.count),
      resetAt,
    };
  } catch (error) {
    log.error("check failed, allowing request", {
      scope: rule.scope,
      message: error instanceof Error ? error.message : String(error),
    });

    return { ok: true, remaining: rule.limit, resetAt };
  }
}

/**
 * Seconds a caller should wait, for a `Retry-After` header.
 */
export function retryAfterSeconds(result: RateLimitResult) {
  return Math.max(1, Math.ceil((result.resetAt.getTime() - Date.now()) / 1000));
}

/**
 * Drops windows that have closed.
 *
 * Called opportunistically from the limiter's own callers rather than on a
 * schedule, following the same pattern as `sweepExpiredReservations` and
 * `sweepExpiredWidgetSessions` — there is no scheduler in this app, so expiry
 * has to ride along on traffic that was happening anyway.
 */
export async function sweepExpiredRateLimits(olderThanMs = 24 * 60 * 60_000) {
  try {
    await prisma.rateLimitBucket.deleteMany({
      where: { windowStart: { lt: new Date(Date.now() - olderThanMs) } },
    });
  } catch {
    // Housekeeping. A failure here costs disk, not correctness.
  }
}
