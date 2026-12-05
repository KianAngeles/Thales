import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import { sectionColumnUpdate, sectionRenumberSql } from "@/src/features/research/server/renumber";

// The outline renumber as two set-based statements (follow-up to PR #185),
// executed against the real schema rather than read. Each statement is one
// UPDATE ... FROM unnest($ids::text[], $values::int[]) scoped by projectId and
// userId, so its cost no longer grows with the outline. The unique index on
// (projectId, order) is not deferrable and Postgres checks it row by row, so
// the first statement parks every moving row on a distinct negative order and
// the second writes the final ones — the same guarantee as the old per-row
// two-pass helper.
//
// What runs here is the exact text and parameters Prisma is handed
// (`Prisma.Sql.text` / `.values`), not a copy.

const MIGRATIONS = [
  "prisma/migrations/20260919090000_add_research_section/migration.sql",
  "prisma/migrations/20261009090000_add_research_section_draft/migration.sql",
  "prisma/migrations/20261010090000_add_research_draft_provenance/migration.sql",
  "prisma/migrations/20261205090000_research_section_parts/migration.sql",
  "prisma/migrations/20261205120000_research_part_formats/migration.sql",
];

let db: PGlite;

async function insert(id: string, order: number, options: { projectId?: string; userId?: string; parentId?: string | null; wordTarget?: number | null } = {}) {
  await db.query(
    `INSERT INTO "ResearchSection" ("id", "slot", "title", "order", "projectId", "userId", "parentId", "wordTarget", "updatedAt")
     VALUES ($1, 'custom', $1, $2, $3, $4, $5, $6, CURRENT_TIMESTAMP)`,
    [id, order, options.projectId ?? "p1", options.userId ?? "u1", options.parentId ?? null, options.wordTarget ?? null],
  );
}

async function orders(projectId = "p1") {
  const { rows } = await db.query<{ id: string; order: number }>(
    `SELECT "id", "order" FROM "ResearchSection" WHERE "projectId" = $1 ORDER BY "order"`,
    [projectId],
  );
  return rows;
}

async function inTransaction(statements: { text: string; values: unknown[] }[], before = "") {
  await db.transaction(async (tx) => {
    if (before) await tx.exec(before);
    for (const statement of statements) await tx.query(statement.text, statement.values);
  });
}

beforeEach(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE TABLE "User" ("id" TEXT PRIMARY KEY);
    CREATE TABLE "ResearchProject" ("id" TEXT PRIMARY KEY);
    CREATE TABLE "ResearchSource" ("id" TEXT PRIMARY KEY);
    CREATE TABLE "ResearchNote" (
      "id" TEXT PRIMARY KEY,
      "content" TEXT NOT NULL DEFAULT '',
      "projectId" TEXT NOT NULL,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE "UserPreference" ("id" TEXT PRIMARY KEY, "userId" TEXT NOT NULL);
    CREATE TYPE "ProgressEventType" AS ENUM ('SUMMARY_SAVED');
    INSERT INTO "User" VALUES ('u1'), ('u2');
    INSERT INTO "ResearchProject" VALUES ('p1'), ('p2');
  `);
  for (const file of MIGRATIONS) await db.exec(`BEGIN;\n${readFileSync(file, "utf8")}\nCOMMIT;`);
}, 60_000);

describe("the set-based renumber", () => {
  it("is exactly two statements, however long the outline", () => {
    const ids = Array.from({ length: 30 }, (_, index) => "s" + index);
    const current = new Map(ids.map((id, index) => [id, index]));

    expect(sectionRenumberSql({ projectId: "p1", userId: "u1" }, [...ids].reverse(), current)).toHaveLength(2);
    expect(sectionRenumberSql({ projectId: "p1", userId: "u1" }, ids.slice(0, 4).reverse(), current)).toHaveLength(2);
  });

  it("is nothing at all when no row moves", () => {
    expect(sectionRenumberSql({ projectId: "p1", userId: "u1" }, ["a", "b"], new Map([["a", 0], ["b", 1]]))).toEqual([]);
  });

  it("reverses a 30-row outline without tripping the unique index", async () => {
    const ids = Array.from({ length: 30 }, (_, index) => "s" + index);
    for (const [index, id] of ids.entries()) await insert(id, index);

    await inTransaction(sectionRenumberSql({ projectId: "p1", userId: "u1" }, [...ids].reverse(), new Map(ids.map((id, index) => [id, index]))));

    expect((await orders()).map((row) => row.id)).toEqual([...ids].reverse());
    expect((await orders()).map((row) => row.order)).toEqual(ids.map((_, index) => index));
  });

  it("needs the parking statement: writing final orders in one statement collides", async () => {
    await insert("a", 0);
    await insert("b", 1);

    await expect(inTransaction([sectionColumnUpdate({ projectId: "p1", userId: "u1" }, "order", ["b", "a"], [0, 1])]))
      .rejects.toThrow(/duplicate key value|unique constraint/i);
    expect(await orders()).toEqual([{ id: "a", order: 0 }, { id: "b", order: 1 }]);
  });

  it("closes the gap a delete leaves, in the same transaction", async () => {
    for (const [index, id] of ["a", "b", "c", "d"].entries()) await insert(id, index);

    await inTransaction(
      sectionRenumberSql({ projectId: "p1", userId: "u1" }, ["a", "c", "d"], new Map([["a", 0], ["c", 2], ["d", 3]])),
      `DELETE FROM "ResearchSection" WHERE "id" = 'b'`,
    );

    expect(await orders()).toEqual([{ id: "a", order: 0 }, { id: "c", order: 1 }, { id: "d", order: 2 }]);
  });

  it("only touches the rows that move", async () => {
    for (const [index, id] of ["a", "b", "c"].entries()) await insert(id, index);
    const [park] = sectionRenumberSql({ projectId: "p1", userId: "u1" }, ["a", "c", "b"], new Map([["a", 0], ["b", 1], ["c", 2]]));

    expect(park.values[0]).toEqual(["c", "b"]);
  });

  it("never moves another project's or another owner's row, even when its id is sent", async () => {
    await insert("a", 0);
    await insert("b", 1);
    await insert("theirs", 0, { projectId: "p2", userId: "u2" });

    await inTransaction(sectionRenumberSql({ projectId: "p1", userId: "u1" }, ["b", "a", "theirs"], new Map([["a", 0], ["b", 1], ["theirs", 5]])));

    expect(await orders()).toEqual([{ id: "b", order: 0 }, { id: "a", order: 1 }]);
    expect(await orders("p2")).toEqual([{ id: "theirs", order: 0 }]);
  });
});

describe("the set-based word-target write", () => {
  it("sets each part's target, nulls included, in one statement scoped to the chapter", async () => {
    await insert("ch", 0);
    await insert("p1a", 1, { parentId: "ch", wordTarget: 500 });
    await insert("p1b", 2, { parentId: "ch", wordTarget: 500 });
    await insert("other", 3, { parentId: null, wordTarget: 900 });

    await inTransaction([
      sectionColumnUpdate({ projectId: "p1", userId: "u1", parentId: "ch" }, "wordTarget", ["p1a", "p1b", "other"], [100, null, 1]),
    ]);
    const { rows } = await db.query<{ id: string; wordTarget: number | null }>(
      `SELECT "id", "wordTarget" FROM "ResearchSection" WHERE "id" IN ('p1a', 'p1b', 'other') ORDER BY "id"`,
    );

    expect(rows).toEqual([
      { id: "other", wordTarget: 900 },
      { id: "p1a", wordTarget: 100 },
      { id: "p1b", wordTarget: null },
    ]);
  });
});
