import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// The `cardPartialRead` migration, executed rather than read.
//
// testing.md §7: with no shadow database the history cannot be replayed, so a
// migration is verified by running its own SQL. This one is a single ADD
// COLUMN, but it lands on a table that already carries hand-written CHECK
// constraints and a trigger — and it has to backfill every existing card as
// a full read, since every card before it was one.

const R2_MIGRATION =
  "prisma/migrations/20260905120000_add_research_source_and_note/migration.sql";
const MIGRATION =
  "prisma/migrations/20260914120000_add_research_card_partial_read/migration.sql";

let db: PGlite;

beforeAll(async () => {
  db = new PGlite();

  await db.exec(`
    CREATE TYPE "AiProvider" AS ENUM ('GEMINI', 'GROQ', 'OPENROUTER');
    CREATE TABLE "User" ("id" TEXT PRIMARY KEY);
    CREATE TABLE "Document" ("id" TEXT PRIMARY KEY);
    CREATE TABLE "ResearchProject" ("id" TEXT PRIMARY KEY);
    INSERT INTO "User"("id") VALUES ('u1');
    INSERT INTO "ResearchProject"("id") VALUES ('p1');
    INSERT INTO "Document"("id") VALUES ('d1');
  `);

  // The same R2 DDL research-source-sql.test.ts runs, minus the enum
  // additions to types this harness does not create.
  await db.exec(
    readFileSync(R2_MIGRATION, "utf8").replace(
      /^ALTER TYPE "(?:DocumentOrigin|UsageFeature|ProgressEventType)"[^;]*;$/gm,
      "",
    ),
  );

  // A card that existed before the migration.
  await db.exec(`
    INSERT INTO "ResearchSource"
      ("id","title","access","origin","documentId","position","updatedAt","projectId","userId","sourceCard","cardGeneratedAt")
    VALUES
      ('before', 'An older paper', 'FULL_TEXT'::"ResearchSourceAccess", 'UPLOAD'::"ResearchSourceOrigin",
       'd1', 0, NOW(), 'p1', 'u1', '{"objective":"O"}', NOW());
  `);

  await db.exec(readFileSync(MIGRATION, "utf8"));
}, 60_000);

afterAll(async () => {
  await db?.close();
});

describe("the partial-read column", () => {
  it("records every existing card as a full read", async () => {
    const result = await db.query<{ cardPartialRead: boolean }>(
      `SELECT "cardPartialRead" FROM "ResearchSource" WHERE "id" = 'before'`,
    );

    expect(result.rows).toEqual([{ cardPartialRead: false }]);
  });

  it("defaults a new source to a full read", async () => {
    await db.exec(`
      INSERT INTO "ResearchSource"
        ("id","title","access","origin","position","updatedAt","projectId","userId")
      VALUES
        ('after', 'A newer paper', 'METADATA_ONLY'::"ResearchSourceAccess", 'MANUAL'::"ResearchSourceOrigin",
         1, NOW(), 'p1', 'u1');
    `);

    const result = await db.query<{ cardPartialRead: boolean }>(
      `SELECT "cardPartialRead" FROM "ResearchSource" WHERE "id" = 'after'`,
    );

    expect(result.rows).toEqual([{ cardPartialRead: false }]);
  });

  it("refuses a null, so no card is ever of unknown extent", async () => {
    await expect(
      db.exec(`UPDATE "ResearchSource" SET "cardPartialRead" = NULL WHERE "id" = 'before'`),
    ).rejects.toThrow(/cardPartialRead/);
  });

  it("leaves the R2 downgrade trigger working", async () => {
    // Detaching the document still downgrades the tier, with the new column in
    // the row the trigger rewrites.
    await db.exec(`
      UPDATE "ResearchSource" SET "cardPartialRead" = true, "documentId" = NULL WHERE "id" = 'before';
    `);

    const result = await db.query<{ access: string; cardPartialRead: boolean }>(
      `SELECT "access", "cardPartialRead" FROM "ResearchSource" WHERE "id" = 'before'`,
    );

    expect(result.rows).toEqual([{ access: "METADATA_ONLY", cardPartialRead: true }]);
  });
});
