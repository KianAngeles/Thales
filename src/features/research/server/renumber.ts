import "server-only";

import { Prisma } from "@prisma/client";

/**
 * Build a collision-safe renumber for rows whose current positions are >= 0.
 * A non-deferrable unique index checks each statement, even in a transaction:
 * park every moving row below zero before assigning the final positions from
 * zero.
 *
 * With `current` (each row's position now), rows already at their final
 * position are left out of both passes: they keep a position no moving row is
 * assigned, so skipping them is still collision-free.
 *
 * Per-row, so its cost grows with the list: used for source positions. Outline
 * sections use the set-based `sectionRenumberSql` below.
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

// --- Outline sections: set-based writes (follow-up to PR #185) -------------
//
// The per-row helper above sends two updates per moving row. On the remote
// database each is a round trip (~140 ms), so a 27-row five-chapter outline
// took ~5.6 s to delete a part. For ResearchSection the renumber is instead
// two statements whatever the outline's length, each one
//   UPDATE "ResearchSection" ... FROM unnest($ids::text[], $values::int[])
// scoped by projectId and userId (and parentId where given). Built here as
// Prisma.Sql, pure; the caller hands each to prisma.$executeRaw inside its
// batched $transaction. Exercised against the real schema in
// test/research-section-renumber-sql.test.ts.

export type SectionScope = { projectId: string; userId: string; parentId?: string };

/** The only columns these writes set; identifiers cannot be parameters. */
const SECTION_COLUMN = {
  order: Prisma.raw('"order"'),
  wordTarget: Prisma.raw('"wordTarget"'),
} as const;

/**
 * One statement setting `column` to `values[i]` on row `ids[i]`, for rows in
 * the scope only: an id from another project or owner matches nothing.
 */
export function sectionColumnUpdate(
  scope: SectionScope,
  column: keyof typeof SECTION_COLUMN,
  ids: readonly string[],
  values: readonly (number | null)[],
): Prisma.Sql {
  const parent = scope.parentId === undefined ? Prisma.empty : Prisma.sql` AND s."parentId" = ${scope.parentId}`;

  return Prisma.sql`UPDATE "ResearchSection" AS s SET ${SECTION_COLUMN[column]} = v.value FROM unnest(${[...ids]}::text[], ${[...values]}::int[]) AS v(id, value) WHERE s."id" = v.id AND s."projectId" = ${scope.projectId} AND s."userId" = ${scope.userId}${parent}`;
}

/**
 * The renumber to `orderedIds` as two statements, or none when no row moves.
 *
 * Postgres checks the non-deferrable (projectId, order) index row by row, so a
 * single statement writing final orders can collide mid-statement. The first
 * statement parks every moving row on a distinct negative order; the second
 * writes the final orders. A row at its final position already (per
 * `current`) is left out of both — no moving row is assigned its position, so
 * that stays collision-free.
 */
export function sectionRenumberSql(
  scope: SectionScope,
  orderedIds: readonly string[],
  current?: ReadonlyMap<string, number>,
): Prisma.Sql[] {
  const moving = orderedIds
    .map((id, index) => ({ id, index }))
    .filter(({ id, index }) => current?.get(id) !== index);

  if (moving.length === 0) {
    return [];
  }

  const ids = moving.map(({ id }) => id);

  return [
    sectionColumnUpdate(scope, "order", ids, moving.map((_, parked) => -(parked + 1))),
    sectionColumnUpdate(scope, "order", ids, moving.map(({ index }) => index)),
  ];
}
