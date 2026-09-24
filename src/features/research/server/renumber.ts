import "server-only";

import type { Prisma } from "@prisma/client";

/**
 * Build a collision-safe renumber for rows whose current positions are >= 0.
 * A non-deferrable unique index checks each statement, even in a transaction:
 * park every row below zero before assigning the final positions from zero.
 *
 * The callback must return a lazy Prisma statement scoped to the owner and
 * project. Execute the whole returned array in one $transaction so a failure
 * rolls back both passes. A caller can include other writes in that same batch.
 */
export function renumberStatements<T>(
  orderedIds: readonly string[],
  updatePosition: (id: string, position: number) => Prisma.PrismaPromise<T>,
): Prisma.PrismaPromise<T>[] {
  return [
    ...orderedIds.map((id, index) => updatePosition(id, -(index + 1))),
    ...orderedIds.map((id, index) => updatePosition(id, index)),
  ];
}
