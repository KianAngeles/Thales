import "server-only";

import { Pool, type PoolConfig } from "pg";
import { CheckedClient, databaseConnection, RefusedConnection } from "@/src/lib/db/connection.mjs";
import { createLogger } from "@/src/lib/logger";

const log = createLogger("database");

/**
 * A client that closes its connection when a query on it times out.
 *
 * The driver gives up on the query but does not cancel it, so a transaction's
 * ROLLBACK queues behind it and is dropped too. Back in the pool, that
 * connection would still be inside the transaction, and later saves on it would
 * report success and never be kept. Closed, the database rolls back.
 */
class ClosingClient extends CheckedClient {
  // The pool always passes a callback.
  connect(...[callback]: unknown[]): never {
    return super.connect((...result: unknown[]) => {
      const [error] = result;
      if (error instanceof RefusedConnection) log.error(error.message);
      (callback as (...all: unknown[]) => void)(...result);
    }) as never;
  }

  // The driver's own overloads pass straight through.
  query(...args: unknown[]): never {
    const result = (super.query as (...all: unknown[]) => unknown).apply(this, args);

    if (result instanceof Promise) {
      result.catch((error: unknown) => {
        if (error instanceof Error && error.message === "Query read timeout") {
          (this as unknown as { connection: { stream: { destroy(): void } } }).connection.stream.destroy();
        }
      });
    }

    return result as never;
  }
}

export function createPool(connectionString: string, overrides: PoolConfig = {}) {
  return new Pool({
    // Per server. Supabase's pooler shares the real connections between
    // servers, so each one keeps few.
    max: 5,
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 30_000,
    // Counts one query, never an AI call: those run between queries, with no
    // connection held. Not `statement_timeout`, a session setting that the
    // transaction pooler would pass on to whoever gets the connection next.
    query_timeout: 30_000,
    ...overrides,
    // Last, so nothing above can loosen how it connects.
    ...databaseConnection(connectionString),
    Client: ClosingClient,
  });
}
