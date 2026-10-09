import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

// The R5 migration, executed rather than read — testing.md §7.
//
// Every statement in it is a column or enum Prisma can see, so `prisma
// validate` would pass a migration file that got any of this wrong. What is
// load-bearing, and only visible by running the file against rows that
// already exist:
//
// - Sections and preferences are live before R5 ships. A NOT NULL column
//   without a default fails on a non-empty table, and a default that is
//   wrong rewrites every existing row at once.
// - `assistMode` defaults to COACH and `aiFirstUsedAt` to nothing. An existing
//   section was written by nobody; a default of DRAFT, or a stamp of "now",
//   would make the R6 AI-use appendix report AI involvement that never
//   happened (grounding-and-citations.md §7).
// - `researchDraftMode` defaults to "assisted" — D4's terms (roadmap.md §11).
//   The next migration renames it up_to_draft (the D4 amendment);
//   test/research-draft-mode-rename-sql.test.ts covers that file.
//   Any other default changes what every existing student is offered.
// - `RESEARCH_SECTION_DRAFTED` is added to an enum an earlier migration
//   created, so the file must not also use it: Postgres refuses a new enum
//   value inside the transaction that adds it (data-model.md §5). The file is
//   run inside one transaction below, as Prisma runs it, so a use would fail
//   here first.

const R4_MIGRATION =
  "prisma/migrations/20260919090000_add_research_section/migration.sql";
const R5_MIGRATION =
  "prisma/migrations/20261009090000_add_research_section_draft/migration.sql";

let db: PGlite;

beforeAll(async () => {
  db = new PGlite();

  // Stubs for what the R4 and R5 files reference and do not create. The
  // ProgressEventType stub carries the values earlier migrations added.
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
    CREATE TABLE "ProgressEvent" (
      "id" TEXT PRIMARY KEY,
      "type" "ProgressEventType" NOT NULL
    );
  `);

  // The table as R4 left it, from R4's own file rather than a copy.
  await db.exec(readFileSync(R4_MIGRATION, "utf8"));

  // Rows that exist before R5 does, as they do in production.
  await db.exec(`
    INSERT INTO "User" VALUES ('u1');
    INSERT INTO "ResearchProject" VALUES ('p1');
    INSERT INTO "ResearchSection"
      ("id", "slot", "title", "order", "projectId", "userId", "updatedAt")
    VALUES
      ('sec-r4', 'introduction', 'Introduction', 0, 'p1', 'u1', CURRENT_TIMESTAMP);
    INSERT INTO "UserPreference" VALUES ('pref-r4', 'u1');
  `);

  await db.exec(`BEGIN;\n${readFileSync(R5_MIGRATION, "utf8")}\nCOMMIT;`);
}, 60_000);

describe("a section that existed before R5", () => {
  it("gets empty halves, Coach mode, and no AI-use stamp", async () => {
    const { rows } = await db.query<{
      studentContent: string;
      aiContent: string;
      assistMode: string;
      aiFirstUsedAt: Date | null;
    }>(
      `SELECT "studentContent", "aiContent", "assistMode"::text AS "assistMode",
              "aiFirstUsedAt"
       FROM "ResearchSection" WHERE "id" = 'sec-r4'`,
    );

    expect(rows).toEqual([
      {
        studentContent: "",
        aiContent: "",
        assistMode: "COACH",
        aiFirstUsedAt: null,
      },
    ]);
  });

  it("can be moved to Structure and to Draft", async () => {
    for (const mode of ["STRUCTURE", "DRAFT"]) {
      await db.query(
        `UPDATE "ResearchSection" SET "assistMode" = $1 WHERE "id" = 'sec-r4'`,
        [mode],
      );

      const { rows } = await db.query<{ assistMode: string }>(
        `SELECT "assistMode"::text AS "assistMode"
         FROM "ResearchSection" WHERE "id" = 'sec-r4'`,
      );

      expect(rows).toEqual([{ assistMode: mode }]);
    }
  });
});

describe("a preference row that existed before R5", () => {
  it("gets the assisted draft mode D4 approved", async () => {
    const { rows } = await db.query<{ researchDraftMode: string }>(
      `SELECT "researchDraftMode" FROM "UserPreference" WHERE "id" = 'pref-r4'`,
    );

    expect(rows).toEqual([{ researchDraftMode: "assisted" }]);
  });
});

describe("the progress event", () => {
  it("can record a drafted section", async () => {
    await db.query(
      `INSERT INTO "ProgressEvent" ("id", "type") VALUES ('e1', $1)`,
      ["RESEARCH_SECTION_DRAFTED"],
    );

    const { rows } = await db.query<{ type: string }>(
      `SELECT "type"::text AS "type" FROM "ProgressEvent" WHERE "id" = 'e1'`,
    );

    expect(rows).toEqual([{ type: "RESEARCH_SECTION_DRAFTED" }]);
  });
});
