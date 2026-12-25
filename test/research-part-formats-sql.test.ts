import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";

// The part-formats migration (research piece 2b), executed rather than read —
// testing.md §7. It only adds three nullable columns; what is asserted is that
// no existing row changes (the provenance trigger fires on UPDATE, never on
// ADD COLUMN) and that the down migration removes exactly what it added.

const MIGRATIONS = [
  "prisma/migrations/20260919090000_add_research_section/migration.sql",
  "prisma/migrations/20261009090000_add_research_section_draft/migration.sql",
  "prisma/migrations/20261010090000_add_research_draft_provenance/migration.sql",
  "prisma/migrations/20261205090000_research_section_parts/migration.sql",
];
const DIR = "prisma/migrations/20261205120000_research_part_formats/";
const NEW_COLUMNS = ["formatOptions", "aiContentFormat", "aiDiagram"];

let db: PGlite;

async function rows() {
  const { rows } = await db.query<Record<string, unknown>>(`SELECT * FROM "ResearchSection" ORDER BY "id"`);
  return rows;
}

async function columns() {
  const { rows } = await db.query<{ column_name: string; is_nullable: string; column_default: string | null }>(
    `SELECT column_name, is_nullable, column_default FROM information_schema.columns WHERE table_name = 'ResearchSection'`,
  );
  return rows;
}

const without = (row: Record<string, unknown>, keys: string[]) =>
  Object.fromEntries(Object.entries(row).filter(([key]) => !keys.includes(key)));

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
    INSERT INTO "User" VALUES ('u1');
    INSERT INTO "ResearchProject" VALUES ('p1');
  `);
  // Seeded before the parts migration so it runs on a real legacy row,
  // including one whose provenance the trigger would rewrite on any UPDATE.
  for (const file of MIGRATIONS.slice(0, 3)) await db.exec(`BEGIN;\n${readFileSync(file, "utf8")}\nCOMMIT;`);
  await db.exec(`
    ALTER TABLE "ResearchSection" DISABLE TRIGGER "ResearchSection_ai_provenance";
    INSERT INTO "ResearchSection"
      ("id", "slot", "title", "order", "projectId", "userId", "updatedAt",
       "studentContent", "aiContent", "aiFirstUsedAt", "aiContentMode", "aiStrongestMode", "wordTarget")
    VALUES
      ('secA', 'introduction', 'Introduction', 0, 'p1', 'u1', '2026-11-02 10:00:00',
       'mine', 'ai text', '2026-10-01 08:00:00', 'DRAFT', 'DRAFT', 1500),
      ('secB', 'methodology', 'Methods', 1, 'p1', 'u1', '2026-11-02 10:00:00',
       'my method', 'legacy ai text', NULL, 'DRAFT', 'STRUCTURE', NULL);
    ALTER TABLE "ResearchSection" ENABLE TRIGGER "ResearchSection_ai_provenance";
  `);
  await db.exec(`BEGIN;\n${readFileSync(MIGRATIONS[3], "utf8")}\nCOMMIT;`);
}, 60_000);

describe("the part-formats migration", () => {
  it("adds three nullable columns with no default, null on every existing row", async () => {
    await db.exec(`BEGIN;\n${readFileSync(DIR + "migration.sql", "utf8")}\nCOMMIT;`);
    const added = (await columns()).filter((column) => NEW_COLUMNS.includes(column.column_name));

    expect(added.map((column) => column.column_name).sort()).toEqual([...NEW_COLUMNS].sort());
    for (const column of added) {
      expect(column.is_nullable).toBe("YES");
      expect(column.column_default).toBeNull();
    }
    for (const row of await rows()) for (const key of NEW_COLUMNS) expect(row[key]).toBeNull();
  });

  it("changes no existing value, provenance included", async () => {
    const before = await rows();
    await db.exec(`BEGIN;\n${readFileSync(DIR + "migration.sql", "utf8")}\nCOMMIT;`);
    const after = await rows();

    expect(after.map((row) => without(row, NEW_COLUMNS))).toEqual(before);
    // The legacy row with no first-use stamp is still unstamped.
    expect(after.find((row) => row.id === "secB")?.aiFirstUsedAt).toBeNull();
  });

  it("goes down to exactly the rows and columns it started from", async () => {
    const before = await rows();
    const columnsBefore = (await columns()).map((column) => column.column_name).sort();
    await db.exec(`BEGIN;\n${readFileSync(DIR + "migration.sql", "utf8")}\nCOMMIT;`);
    await db.exec(`UPDATE "ResearchSection" SET "aiContentFormat" = 'ipo', "aiDiagram" = '{}'::jsonb WHERE "id" = 'secA'`);
    await db.exec(`BEGIN;\n${readFileSync(DIR + "down.sql", "utf8")}\nCOMMIT;`);

    expect((await columns()).map((column) => column.column_name).sort()).toEqual(columnsBefore);
    // Only the columns the migration added went; the trigger's own stamps from
    // the UPDATE above are the only other difference.
    expect((await rows()).map((row) => without(row, ["updatedAt"]))).toEqual(
      before.map((row) => without(row, ["updatedAt"])),
    );
  });
});
