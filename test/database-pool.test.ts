import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ pool: vi.fn(), prisma: vi.fn() }));

vi.mock("pg", () => ({ Pool: class { constructor(options: unknown) { mocks.pool(options); } }, Client: class {} }));
vi.mock("@prisma/adapter-pg", () => ({ PrismaPg: class {} }));
vi.mock("@prisma/client", () => ({ PrismaClient: class { constructor(options: unknown) { mocks.prisma(options); } } }));
vi.mock("@/src/lib/config/env", () => ({ env: { databaseUrl: "postgresql://example" }, isProduction: true }));

it("keeps few connections and gives up on ones that hang", async () => {
  await import("@/src/lib/db/client");

  expect(mocks.pool).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    connectionString: "postgresql://example",
    max: 5,
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 30_000,
    query_timeout: 30_000,
    ssl: expect.objectContaining({ ca: readFileSync("certs/supabase-ca.crt", "utf8"), rejectUnauthorized: true }),
  }));
  // As long as anything else waits for a connection. Prisma's own default is 2 s.
  expect(mocks.prisma).toHaveBeenCalledWith(expect.objectContaining({ transactionOptions: { maxWait: 10_000 } }));
});
