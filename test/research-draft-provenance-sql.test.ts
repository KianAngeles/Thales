import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

// The R5-4 migration, executed rather than read — testing.md §7.
//
// `aiFirstUsedAt` is the fact the R6 AI-use appendix is built from: a model
// wrote into this section, and when it first did. grounding-and-citations.md §7
// makes two promises about it — it is set the first time `aiContent` is
// non-empty, and it is never cleared — and R5-4 moves both into the database,
// so they hold for every write path there is or will be, not only the ones
// that remembered:
//
// - Stamped by the database when `aiContent` first becomes non-empty, at the
//   database's own clock. A caller cannot backdate it, and cannot stamp a
//   section the model never wrote into.
// - Once set, never cleared and never moved — not by a student editing or
//   emptying the AI text, not by a regeneration, not by a mode change, and not
//   by an update that names the column outright.
//
// The two new columns are additive and defaulted: `aiPackSourceIds`, the pack
// order `[Sn]` in aiContent resolves against (the brief's `packSourceIds`, as
// a column), and `aiContentMode`, whether the current aiContent is a Structure
// scaffold or a Draft (§7's "marked as").

const MIGRATIONS = [
  "prisma/migrations/20260919090000_add_research_section/migration.sql",
  "prisma/migrations/20261009090000_add_research_section_draft/migration.sql",
  "prisma/migrations/20261010090000_add_research_draft_provenance/migration.sql",
];

let db: PGlite;

const DAY_MS = 24 * 60 * 60 * 1000;

type Provenance = {
  aiContent: string;
  aiFirstUsedAt: Date | null;
  aiContentMode: string | null;
  aiPackSourceIds: string[];
};

async function provenance(): Promise<Provenance> {
  const { rows } = await db.query<Provenance>(
    `SELECT "aiContent", "aiFirstUsedAt", "aiContentMode"::text AS "aiContentMode",
            "aiPackSourceIds"
     FROM "ResearchSection" WHERE "id" = 'sec'`,
  );

  return rows[0];
}

/** One statement, as its own transaction — each write a separate request. */
async function write(sql: string) {
  await db.exec(sql);
}

beforeAll(async () => {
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

  for (const file of MIGRATIONS) {
    await db.exec(`BEGIN;\n${readFileSync(file, "utf8")}\nCOMMIT;`);
  }
}, 60_000);

beforeEach(async () => {
  // A section as it stands before any AI wrote into it.
  await db.exec(`
    DELETE FROM "ResearchSection";
    INSERT INTO "ResearchSection"
      ("id", "slot", "title", "order", "projectId", "userId", "updatedAt")
    VALUES ('sec', 'introduction', 'Introduction', 0, 'p1', 'u1', CURRENT_TIMESTAMP);
  `);
});

describe("the new columns", () => {
  it("default to an empty pack order and no content mode", async () => {
    const row = await provenance();

    expect(row.aiPackSourceIds).toEqual([]);
    expect(row.aiContentMode).toBeNull();
    expect(row.aiFirstUsedAt).toBeNull();
  });
});

describe("aiFirstUsedAt is set", () => {
  it("the first time aiContent becomes non-empty", async () => {
    await write(`UPDATE "ResearchSection" SET "aiContent" = 'Generated draft.' WHERE "id" = 'sec'`);

    expect((await provenance()).aiFirstUsedAt).toBeInstanceOf(Date);
  });

  it("by the database, not by a caller backdating it", async () => {
    await write(`
      UPDATE "ResearchSection"
      SET "aiContent" = 'Generated draft.', "aiFirstUsedAt" = '2001-01-01'
      WHERE "id" = 'sec'
    `);

    const stamped = (await provenance()).aiFirstUsedAt as Date;

    // Near now, not 2001. Within a day rather than to the second: TIMESTAMP(3)
    // carries no zone, so the driver reads it back in local time.
    expect(Math.abs(Date.now() - stamped.getTime())).toBeLessThan(DAY_MS);
  });

  it("never on a section the model has not written into", async () => {
    await write(`UPDATE "ResearchSection" SET "aiFirstUsedAt" = CURRENT_TIMESTAMP WHERE "id" = 'sec'`);

    expect((await provenance()).aiFirstUsedAt).toBeNull();
  });
});

describe("once set, aiFirstUsedAt is never cleared or moved", () => {
  let first: Date;

  beforeEach(async () => {
    await write(`UPDATE "ResearchSection" SET "aiContent" = 'First draft.' WHERE "id" = 'sec'`);
    first = (await provenance()).aiFirstUsedAt as Date;
    expect(first).toBeInstanceOf(Date);
  });

  it("by a regeneration", async () => {
    await write(`UPDATE "ResearchSection" SET "aiContent" = 'Second draft.' WHERE "id" = 'sec'`);

    expect((await provenance()).aiFirstUsedAt).toEqual(first);
  });

  it("by a student revising the AI text", async () => {
    await write(`UPDATE "ResearchSection" SET "aiContent" = 'First draft, rewritten by me.' WHERE "id" = 'sec'`);

    expect((await provenance()).aiFirstUsedAt).toEqual(first);
  });

  it("by a student deleting the AI text entirely", async () => {
    await write(`UPDATE "ResearchSection" SET "aiContent" = '' WHERE "id" = 'sec'`);

    expect((await provenance()).aiFirstUsedAt).toEqual(first);
  });

  it("by a mode change", async () => {
    await write(`UPDATE "ResearchSection" SET "assistMode" = 'COACH' WHERE "id" = 'sec'`);
    await write(`UPDATE "ResearchSection" SET "assistMode" = 'DRAFT' WHERE "id" = 'sec'`);

    expect((await provenance()).aiFirstUsedAt).toEqual(first);
  });

  it("by an update that clears the column outright", async () => {
    await write(`UPDATE "ResearchSection" SET "aiFirstUsedAt" = NULL WHERE "id" = 'sec'`);

    expect((await provenance()).aiFirstUsedAt).toEqual(first);
  });

  it("by an update that moves it", async () => {
    await write(`UPDATE "ResearchSection" SET "aiFirstUsedAt" = '2030-01-01' WHERE "id" = 'sec'`);

    expect((await provenance()).aiFirstUsedAt).toEqual(first);
  });
});

describe("a section created with AI text already in it", () => {
  it("is stamped on insert", async () => {
    await write(`
      INSERT INTO "ResearchSection"
        ("id", "slot", "title", "order", "projectId", "userId", "updatedAt", "aiContent")
      VALUES ('sec-2', 'discussion', 'Discussion', 1, 'p1', 'u1', CURRENT_TIMESTAMP, 'Imported draft.')
    `);

    const { rows } = await db.query<{ aiFirstUsedAt: Date | null }>(
      `SELECT "aiFirstUsedAt" FROM "ResearchSection" WHERE "id" = 'sec-2'`,
    );

    expect(rows[0].aiFirstUsedAt).toBeInstanceOf(Date);
  });
});
