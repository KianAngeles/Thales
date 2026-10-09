import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

// The researchDraftMode rename, executed rather than read — testing.md §7.
//
// coach → coach_only, off → up_to_structure, assisted → up_to_draft: each
// stored value now says what it permits and matches its settings label (the
// D4 amendment, roadmap.md §11). It is a data migration over a plain text
// column, so nothing Prisma checks can see a wrong mapping. What is
// load-bearing:
//
// - A row that took R5-1's "assisted" default becomes up_to_draft. Left
//   alone, the code would read it as unrecognised and drop the student to
//   coach_only without their choosing it.
// - A hand-set old value lands on the name that means the same thing. off
//   mapped to up_to_draft would hand Draft to someone who turned it off.
// - A value that was never one of the three is left exactly as it is. The
//   code reads it as coach_only; the migration must not guess, and a CASE
//   with no ELSE run over every row would write NULL into a NOT NULL column.
// - A row created afterwards gets up_to_draft.

const R4_MIGRATION =
  "prisma/migrations/20260919090000_add_research_section/migration.sql";
const R5_MIGRATION =
  "prisma/migrations/20261009090000_add_research_section_draft/migration.sql";
const RENAME_MIGRATION =
  "prisma/migrations/20261009120000_rename_research_draft_mode_values/migration.sql";

let db: PGlite;

async function draftMode(id: string) {
  const { rows } = await db.query<{ researchDraftMode: string }>(
    `SELECT "researchDraftMode" FROM "UserPreference" WHERE "id" = $1`,
    [id],
  );

  return rows[0]?.researchDraftMode;
}

beforeAll(async () => {
  db = new PGlite();

  // Stubs for what the R4 and R5 files reference and do not create.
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
    CREATE TABLE "UserPreference" (
      "id" TEXT PRIMARY KEY,
      "userId" TEXT NOT NULL
    );
    CREATE TYPE "ProgressEventType" AS ENUM (
      'SUMMARY_SAVED', 'FLASHCARDS_SAVED', 'QUIZ_SAVED', 'QUIZ_COMPLETED',
      'FLASHCARDS_REVIEWED', 'RESEARCH_SOURCE_READ', 'RESEARCH_SYNTHESIS_SAVED'
    );
  `);

  // The column as R5-1 left it, from the migration files themselves.
  await db.exec(readFileSync(R4_MIGRATION, "utf8"));
  await db.exec(`BEGIN;\n${readFileSync(R5_MIGRATION, "utf8")}\nCOMMIT;`);

  // Rows that exist before the rename: one on the old default, one per
  // hand-set old value, and one holding something that was never valid.
  await db.exec(`
    INSERT INTO "UserPreference" ("id", "userId") VALUES ('pref-default', 'u1');
    INSERT INTO "UserPreference" ("id", "userId", "researchDraftMode") VALUES
      ('pref-off', 'u2', 'off'),
      ('pref-coach', 'u3', 'coach'),
      ('pref-unknown', 'u4', 'institution');
  `);

  await db.exec(`BEGIN;\n${readFileSync(RENAME_MIGRATION, "utf8")}\nCOMMIT;`);
}, 60_000);

describe("rows that predate the rename", () => {
  it("moves a row on the old default to up_to_draft", async () => {
    expect(await draftMode("pref-default")).toBe("up_to_draft");
  });

  it("carries each hand-set old value to the name that means the same", async () => {
    expect(await draftMode("pref-off")).toBe("up_to_structure");
    expect(await draftMode("pref-coach")).toBe("coach_only");
  });

  it("leaves a value that was never one of the three untouched", async () => {
    expect(await draftMode("pref-unknown")).toBe("institution");
  });
});

describe("a row created after the rename", () => {
  it("gets up_to_draft", async () => {
    await db.exec(
      `INSERT INTO "UserPreference" ("id", "userId") VALUES ('pref-new', 'u5')`,
    );

    expect(await draftMode("pref-new")).toBe("up_to_draft");
  });
});
