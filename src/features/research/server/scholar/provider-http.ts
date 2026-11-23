import "server-only";

import { env } from "@/src/lib/config/env";

export class ScholarProviderError extends Error {
  constructor(readonly reason: "configuration" | "busy" | "backoff" | "unavailable" | "invalid-response", readonly status?: number, readonly retryAt?: number) {
    super("Scholar provider " + reason);
    this.name = "ScholarProviderError";
  }
}

function delayFor(header: string | null, now: number) {
  const delay = /^\d+$/.test(header ?? "") ? Number(header) * 1000 : Date.parse(header ?? "") - now;
  return Number.isFinite(delay) ? Math.max(1000, delay) : 30_000;
}

/** One isolated request budget per provider, including reading the response body. */
export function createProviderRequest(concurrency: number, spacingMs = 0) {
  let active = 0;
  let nextStart = 0;

  return async function request(url: URL, options: {
    format?: "text";
    allowMissing?: boolean;
    method?: "POST";
    headers?: Record<string, string>;
    body?: string;
  } = {}): Promise<unknown> {
    if (!env.scholarContactEmail) throw new ScholarProviderError("configuration");
    const now = Date.now();
    if (now < nextStart) throw new ScholarProviderError("backoff", undefined, nextStart);
    if (active >= concurrency) throw new ScholarProviderError("busy");
    active += 1;
    nextStart = now + spacingMs;
    try {
      const response = await fetch(url, {
        method: options.method,
        body: options.body,
        headers: {
          Accept: options.format === "text" ? "application/atom+xml" : "application/json",
          "User-Agent": "Thales Scholar Search (mailto:" + env.scholarContactEmail + ")",
          ...options.headers,
        },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(8_000),
      });
      if (!response.ok) {
        if (response.status === 429 || response.status === 503) {
          const received = Date.now();
          nextStart = Math.max(nextStart, received + delayFor(response.headers.get("retry-after"), received));
        }
        await response.body?.cancel().catch(() => undefined);
        if (response.status === 404 && options.allowMissing) return undefined;
        throw new ScholarProviderError("unavailable", response.status,
          response.status === 429 || response.status === 503 ? nextStart : undefined);
      }
      try {
        return options.format === "text" ? await response.text() : await response.json();
      } catch {
        throw new ScholarProviderError("invalid-response");
      }
    } catch (error) {
      if (error instanceof ScholarProviderError) throw error;
      throw new ScholarProviderError("unavailable");
    } finally {
      active -= 1;
    }
  };
}
