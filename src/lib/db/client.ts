import "server-only";

import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import type { Pool } from "pg";
import { env, isProduction } from "@/src/lib/config/env";
import { createPool } from "@/src/lib/db/pool";

// `server-only` rather than a comment. This module and everything that reaches
// it is the reason the boundary exists: a client component that value-imports
// a query helper would otherwise pull the driver, the pool, and the connection
// string into a browser bundle.

const connectionString = env.databaseUrl;

const globalForPrisma = globalThis as typeof globalThis & {
  pgPool?: Pool;
  prisma?: PrismaClient;
};

const pool =
  globalForPrisma.pgPool ??
  createPool(connectionString);

const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    adapter: new PrismaPg(pool),
    // Waits for a free connection as long as any other query does.
    transactionOptions: { maxWait: 10_000 },
  });

if (!isProduction) {
  globalForPrisma.pgPool = pool;
  globalForPrisma.prisma = prisma;
}

export { prisma };
