import "server-only";

import type { Prisma } from "@prisma/client";

/**
 * Build a collision-safe renumber for rows whose current positions are >= 0.
 * A non-deferrable unique index checks each statement, even in a transaction:
 * park every moving row below zero before assigning the final positions from
 * zero.
 *
 * With `current` (each row's position now), rows already at their final
 * position are left out of both passes: they keep a position no moving row is
 * assigned, so skipping them is still collision-free, and a project of ~27
 * outline rows no longer sends two updates per row (which ran past the 5 s
 * transaction limit on a remote database).
 *
 * The callback must return a lazy Prisma statement scoped to the owner and
 * project. Execute the whole returned array in one $transaction so a failure
 * rolls back both passes. A caller can include other writes in that same batch.
 */
export function renumberStatements<T>(
  orderedIds: readonly string[],
  updatePosition: (id: string, position: number) => Prisma.PrismaPromise<T>,
  current?: ReadonlyMap<string, number>,
): Prisma.PrismaPromise<T>[] {
  const moving = orderedIds
    .map((id, index) => ({ id, index }))
    .filter(({ id, index }) => current?.get(id) !== index);

  return [
    ...moving.map(({ id }, parked) => updatePosition(id, -(parked + 1))),
    ...moving.map(({ id, index }) => updatePosition(id, index)),
  ];
}

/**
 * Options for an outline write's batched transaction. The default 5 s limit
 * is measured from the first statement, and each statement is a round trip
 * to the database, so a large renumber on a remote database needs longer.
 */
export const RENUMBER_TRANSACTION = { timeout: 20_000, maxWait: 10_000 } as const;
