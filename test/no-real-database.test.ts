import { afterEach, expect, it, vi } from "vitest";

// Normal test runs never reach a real database: test/setup.ts replaces every
// address before anything reads one.

const REAL = "postgresql://owner:secret@db.example.com:5432/postgres";
const NOWHERE = "postgresql://nobody@127.0.0.1:1/none";

// Read before any test, and before anything here loads the setup, so this is what
// the config's `setupFiles` left. DIRECT_URL is the proof: the usual command
// sets a safe DATABASE_URL of its own.
const atStart = [process.env.DATABASE_URL, process.env.DIRECT_URL];

afterEach(() => {
  process.env.DATABASE_URL = NOWHERE;
  process.env.DIRECT_URL = NOWHERE;
});

it("has no real address before any test runs", () => {
  // Not compared directly: a failure must not print a real address.
  expect(atStart.map((address) => address === NOWHERE)).toEqual([true, true]);
});

it("replaces an address from .env or the shell", async () => {
  process.env.DATABASE_URL = REAL;
  process.env.DIRECT_URL = REAL;
  vi.resetModules();
  await import("./setup");
  expect([process.env.DATABASE_URL, process.env.DIRECT_URL]).toEqual([NOWHERE, NOWHERE]);
});

it("leaves the app's own client, and Prisma's commands, with nothing to reach", async () => {
  expect([process.env.DATABASE_URL, process.env.DIRECT_URL]).toEqual([NOWHERE, NOWHERE]);

  const { env } = await import("@/src/lib/config/env");
  expect(env.databaseUrl).toBe(NOWHERE);

  const { prisma } = await import("@/src/lib/db/client");
  await expect(prisma.user.count()).rejects.toThrow();
  await (globalThis as { pgPool?: { end(): Promise<void> } }).pgPool?.end();
});
