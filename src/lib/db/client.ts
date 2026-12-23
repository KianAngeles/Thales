import "server-only";

import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { Pool } from "pg";
import { env, isProduction } from "@/src/lib/config/env";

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
  new Pool({
    connectionString,
    // Per server. Supabase's pooler shares the real connections between
    // servers, so each one keeps few.
    max: 5,
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 30_000,
    // Counts one query, never an AI call: those run between queries, with no
    // connection held. Not `statement_timeout`, a session setting that the
    // transaction pooler would pass on to whoever gets the connection next.
    query_timeout: 30_000,
  });

const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    adapter: new PrismaPg(pool),
  });

if (!isProduction) {
  globalForPrisma.pgPool = pool;
  globalForPrisma.prisma = prisma;
}

export { prisma };
