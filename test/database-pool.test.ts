import { expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ pool: vi.fn() }));

vi.mock("pg", () => ({ Pool: class { constructor(options: unknown) { mocks.pool(options); } } }));
vi.mock("@prisma/adapter-pg", () => ({ PrismaPg: class {} }));
vi.mock("@prisma/client", () => ({ PrismaClient: class {} }));
vi.mock("@/src/lib/config/env", () => ({ env: { databaseUrl: "postgresql://example" }, isProduction: true }));

it("keeps few connections and gives up on ones that hang", async () => {
  await import("@/src/lib/db/client");

  expect(mocks.pool).toHaveBeenCalledExactlyOnceWith({
    connectionString: "postgresql://example",
    max: 5,
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 30_000,
    query_timeout: 30_000,
  });
});
