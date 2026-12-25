import "server-only";

import { Prisma } from "@prisma/client";

// Set-based renumbers for ordered rows (PR #186 for sections, then sources).
//
// Both tables keep their order in a column under a non-deferrable unique
// index — (projectId, order) on ResearchSection, (projectId, position) on
// ResearchSource — and Postgres checks it row by row, even inside a
// transaction. A renumber is therefore two statements whatever the list's
// length, each one
//   UPDATE <table> ... FROM unnest($ids::text[], $values::int[])
// scoped by projectId and userId: the first parks every moving row on a
// distinct negative value, the second writes the final ones. On the remote
// database each statement is a round trip (~140 ms), so this replaced the old
// per-row helper's two updates per row (a 27-row outline took ~5.6 s).
//
// Built here as Prisma.Sql, pure; the caller hands each to prisma.$executeRaw
// inside its batched (array-form) $transaction, so a failure rolls back both.
// Exercised against the real schema in test/research-section-renumber-sql.test.ts.

/**
 * The rows that move, in their new order. With `current` (each row's position
 * now), a row already at its final position is left out: no moving row is
 * assigned that position, so skipping it stays collision-free.
 */
function movingRows(orderedIds: readonly string[], current?: ReadonlyMap<string, number>) {
  return orderedIds
    .map((id, index) => ({ id, index }))
    .filter(({ id, index }) => current?.get(id) !== index);
}

/** Park on distinct negatives, then the final values, through `update`. */
function twoPass(
  orderedIds: readonly string[],
  current: ReadonlyMap<string, number> | undefined,
  update: (ids: string[], values: number[]) => Prisma.Sql,
): Prisma.Sql[] {
  const moving = movingRows(orderedIds, current);

  if (moving.length === 0) {
    return [];
  }

  const ids = moving.map(({ id }) => id);

  return [
    update(ids, moving.map((_, parked) => -(parked + 1))),
    update(ids, moving.map(({ index }) => index)),
  ];
}

// --- Outline sections --------------------------------------------------------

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

/** The outline renumber to `orderedIds` as two statements, or none when no row moves. */
export function sectionRenumberSql(
  scope: SectionScope,
  orderedIds: readonly string[],
  current?: ReadonlyMap<string, number>,
): Prisma.Sql[] {
  return twoPass(orderedIds, current, (ids, values) => sectionColumnUpdate(scope, "order", ids, values));
}

// --- Sources -----------------------------------------------------------------

export type SourceScope = { projectId: string; userId: string };

/** One statement setting each source's position, for sources in the scope only. */
function sourcePositionUpdate(scope: SourceScope, ids: readonly string[], positions: readonly number[]): Prisma.Sql {
  return Prisma.sql`UPDATE "ResearchSource" AS s SET "position" = v.value FROM unnest(${[...ids]}::text[], ${[...positions]}::int[]) AS v(id, value) WHERE s."id" = v.id AND s."projectId" = ${scope.projectId} AND s."userId" = ${scope.userId}`;
}

/**
 * The source list renumbered to `orderedIds` as two statements, or none when
 * no source moves. Pass `current` (positions read just before) so a one-row
 * move only writes the rows that move.
 */
export function sourcePositionSql(
  scope: SourceScope,
  orderedIds: readonly string[],
  current?: ReadonlyMap<string, number>,
): Prisma.Sql[] {
  return twoPass(orderedIds, current, (ids, positions) => sourcePositionUpdate(scope, ids, positions));
}
