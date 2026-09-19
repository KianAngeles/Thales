import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

// The hand-written SQL in the R4 migration, executed rather than read.
//
// No shadowDatabaseUrl is configured (roadmap.md §12, risk 13), so the
// migration history cannot be replayed and nothing verifies that it still
// reproduces the schema. `testing.md` §7 makes executing it the standing
// requirement for any phase that appends SQL, and R4's file is hand-written
// even though its statements came from a schema-to-schema diff — a typo in the
// copy would pass `prisma validate`, which never reads this file.
//
// What is actually load-bearing here, and invisible to Prisma:
//
// - `@@unique([projectId, order])` is what makes skeleton creation idempotent
//   under a double-submit. The R4 server layer relies on `skipDuplicates`
//   rather than a read-then-write, which the transaction pooler cannot make
//   safe, so if this index is ever lost the outline silently doubles.
// - The unique index is **not** deferrable, which is why reordering cannot
//   simply write the final positions. That is asserted below, because it is
//   the reason `reorderSections` is shaped the way it is.
// - `ResearchNote.sectionId` is SetNull while `_SectionSources` cascades. Those
//   differ on purpose and a migration that got them the wrong way round would
//   destroy a student's notes when they deleted a section.
//
// The statements come out of the migration file itself, not a copy pasted into
// this test. A copy would keep passing after the file it was copied from
// changed, which is the one failure a test like this must not have.

const MIGRATION =
  "prisma/migrations/20260919090000_add_research_section/migration.sql";

let db: PGlite;

beforeAll(async () => {
  db = new PGlite();

  // Stubs for what R4 references and does not create. Only the columns R4's
  // own foreign keys point at.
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
  `);

  await db.exec(readFileSync(MIGRATION, "utf8"));

  await db.exec(`
    INSERT INTO "User" VALUES ('u1'), ('u2');
    INSERT INTO "ResearchProject" VALUES ('p1'), ('p2');
    INSERT INTO "ResearchSource" VALUES ('s1'), ('s2');
  `);
}, 60_000);

/** One section row, with only the columns a caller cares about. */
async function insertSection(
  id: string,
  projectId: string,
  order: number,
  userId = "u1",
) {
  await db.exec(`
    INSERT INTO "ResearchSection"
      ("id", "slot", "title", "order", "projectId", "userId", "updatedAt")
    VALUES
      ('${id}', 'introduction', 'Introduction', ${order}, '${projectId}', '${userId}', CURRENT_TIMESTAMP);
  `);
}

beforeEach(async () => {
  await db.exec(`
    DELETE FROM "_SectionSources";
    DELETE FROM "ResearchNote";
    DELETE FROM "ResearchSection";
  `);
});

describe("the migration applies", () => {
  it("creates the section table and the join table", async () => {
    const tables = await db.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_name IN ('ResearchSection', '_SectionSources')`,
    );

    expect(tables.rows.map((row) => row.table_name).sort()).toEqual([
      "ResearchSection",
      "_SectionSources",
    ]);
  });

  it("defaults generationCount to zero and leaves the brief null", async () => {
    await insertSection("sec1", "p1", 0);

    const rows = await db.query<{
      generationCount: number;
      brief: unknown;
      briefEditedAt: unknown;
    }>(
      `SELECT "generationCount", "brief", "briefEditedAt" FROM "ResearchSection"`,
    );

    // A section exists before its brief does: the skeleton is created without
    // an AI call, and generation is a separate, metered step.
    expect(rows.rows[0].generationCount).toBe(0);
    expect(rows.rows[0].brief).toBeNull();
    expect(rows.rows[0].briefEditedAt).toBeNull();
  });
});

describe("@@unique([projectId, order])", () => {
  it("refuses two sections at the same order in one project", async () => {
    await insertSection("sec1", "p1", 0);

    await expect(insertSection("sec2", "p1", 0)).rejects.toThrow(
      /duplicate key value|unique constraint/i,
    );
  });

  it("allows the same order in a different project", async () => {
    // Otherwise two students, or one student's two papers, would compete for
    // the same positions.
    await insertSection("sec1", "p1", 0);

    await expect(insertSection("sec2", "p2", 0)).resolves.toBeUndefined();
  });

  it("is not deferrable, so a reorder cannot write final positions directly", async () => {
    // This is the constraint that shapes `reorderSections`. Writing the final
    // order one row at a time collides mid-statement even inside a single
    // transaction, because the index is checked immediately rather than at
    // commit. The two-phase renumber in server/sections.ts exists for this,
    // and if this ever starts passing, that shape is no longer necessary.
    await insertSection("sec1", "p1", 0);
    await insertSection("sec2", "p1", 1);

    await expect(
      db.exec(`
        BEGIN;
        UPDATE "ResearchSection" SET "order" = 0 WHERE "id" = 'sec2';
        UPDATE "ResearchSection" SET "order" = 1 WHERE "id" = 'sec1';
        COMMIT;
      `),
    ).rejects.toThrow(/duplicate key value|unique constraint/i);

    await db.exec("ROLLBACK;").catch(() => {});
  });

  it("accepts the two-phase renumber the server actually uses", async () => {
    await insertSection("sec1", "p1", 0);
    await insertSection("sec2", "p1", 1);

    // Negative placeholders first, final values second. Negatives cannot
    // collide with the rows still holding their old non-negative order.
    await db.exec(`
      BEGIN;
      UPDATE "ResearchSection" SET "order" = -1 WHERE "id" = 'sec2';
      UPDATE "ResearchSection" SET "order" = -2 WHERE "id" = 'sec1';
      UPDATE "ResearchSection" SET "order" = 0 WHERE "id" = 'sec2';
      UPDATE "ResearchSection" SET "order" = 1 WHERE "id" = 'sec1';
      COMMIT;
    `);

    const rows = await db.query<{ id: string }>(
      `SELECT "id" FROM "ResearchSection" ORDER BY "order" ASC`,
    );

    expect(rows.rows.map((row) => row.id)).toEqual(["sec2", "sec1"]);
  });
});

describe("deleting a section and closing the gap", () => {
  /** A four-section outline, orders 0-3. */
  async function fourSections() {
    await insertSection("sec1", "p1", 0);
    await insertSection("sec2", "p1", 1);
    await insertSection("sec3", "p1", 2);
    await insertSection("sec4", "p1", 3);
  }

  async function orders() {
    const rows = await db.query<{ id: string; order: number }>(
      `SELECT "id", "order" FROM "ResearchSection" WHERE "projectId" = 'p1' ORDER BY "order" ASC`,
    );

    return rows.rows;
  }

  it("leaves a hole when the delete does not renumber", async () => {
    // What the bug looked like. The board renders `order + 1`, so [0,2,3] reads
    // as sections 1, 3, 4 after a reload, and nextOrder takes max + 1 so every
    // later section is appended past the gap rather than into it.
    await fourSections();

    await db.exec(`DELETE FROM "ResearchSection" WHERE "id" = 'sec2'`);

    expect((await orders()).map((row) => row.order)).toEqual([0, 2, 3]);
  });

  it("does NOT collide when a shift-down is written in one ascending pass", async () => {
    // Worth pinning because it corrects the obvious assumption. A delete-and-
    // shift-down is *not* the same hazard as a reorder: read ascending, the i-th
    // survivor holds an order >= i, and the slot being written was just vacated —
    // by the delete, or by the previous statement. So this succeeds.
    //
    // `deleteSection` still routes through the shared two-phase helper, for the
    // reasons its docstring gives: one renumber implementation rather than two,
    // and safety for any target ordering rather than only a monotonic one. This
    // test exists so nobody "discovers" that the second pass is redundant here
    // and removes it from the shared helper, where reordering does need it.
    await fourSections();

    await db.exec(`
      BEGIN;
      DELETE FROM "ResearchSection" WHERE "id" = 'sec2';
      UPDATE "ResearchSection" SET "order" = 1 WHERE "id" = 'sec3';
      UPDATE "ResearchSection" SET "order" = 2 WHERE "id" = 'sec4';
      COMMIT;
    `);

    expect((await orders()).map((row) => row.order)).toEqual([0, 1, 2]);
  });

  it("renumbers an already-holed outline without colliding either", async () => {
    // The state the bug left behind, which a later delete or reorder has to be
    // able to repair.
    await insertSection("sec1", "p1", 0);
    await insertSection("sec3", "p1", 2);
    await insertSection("sec4", "p1", 3);

    await db.exec(`
      BEGIN;
      UPDATE "ResearchSection" SET "order" = -1 WHERE "id" = 'sec1';
      UPDATE "ResearchSection" SET "order" = -2 WHERE "id" = 'sec3';
      UPDATE "ResearchSection" SET "order" = -3 WHERE "id" = 'sec4';
      UPDATE "ResearchSection" SET "order" = 0 WHERE "id" = 'sec1';
      UPDATE "ResearchSection" SET "order" = 1 WHERE "id" = 'sec3';
      UPDATE "ResearchSection" SET "order" = 2 WHERE "id" = 'sec4';
      COMMIT;
    `);

    expect((await orders()).map((row) => row.order)).toEqual([0, 1, 2]);
  });

  it("accepts the delete-and-renumber the server actually issues", async () => {
    // One batch: the delete, then the survivors parked on negative orders, then
    // their final ones. No observable state has the section gone and a hole left.
    await fourSections();

    await db.exec(`
      BEGIN;
      DELETE FROM "ResearchSection" WHERE "id" = 'sec2';
      UPDATE "ResearchSection" SET "order" = -1 WHERE "id" = 'sec1';
      UPDATE "ResearchSection" SET "order" = -2 WHERE "id" = 'sec3';
      UPDATE "ResearchSection" SET "order" = -3 WHERE "id" = 'sec4';
      UPDATE "ResearchSection" SET "order" = 0 WHERE "id" = 'sec1';
      UPDATE "ResearchSection" SET "order" = 1 WHERE "id" = 'sec3';
      UPDATE "ResearchSection" SET "order" = 2 WHERE "id" = 'sec4';
      COMMIT;
    `);

    expect(await orders()).toEqual([
      { id: "sec1", order: 0 },
      { id: "sec3", order: 1 },
      { id: "sec4", order: 2 },
    ]);
  });

  it("frees the order a new section then appends into", async () => {
    // The second half of the bug: with the gap closed, max + 1 lands at the end
    // of the outline rather than past a hole in it.
    await fourSections();

    await db.exec(`
      BEGIN;
      DELETE FROM "ResearchSection" WHERE "id" = 'sec2';
      UPDATE "ResearchSection" SET "order" = -1 WHERE "id" = 'sec1';
      UPDATE "ResearchSection" SET "order" = -2 WHERE "id" = 'sec3';
      UPDATE "ResearchSection" SET "order" = -3 WHERE "id" = 'sec4';
      UPDATE "ResearchSection" SET "order" = 0 WHERE "id" = 'sec1';
      UPDATE "ResearchSection" SET "order" = 1 WHERE "id" = 'sec3';
      UPDATE "ResearchSection" SET "order" = 2 WHERE "id" = 'sec4';
      COMMIT;
    `);

    const next = await db.query<{ max: number | null }>(
      `SELECT max("order") AS max FROM "ResearchSection" WHERE "projectId" = 'p1'`,
    );

    expect((next.rows[0].max ?? -1) + 1).toBe(3);
  });
});

describe("deleting a section", () => {
  it("keeps the student's notes and clears their sectionId", async () => {
    // The promise the delete confirmation makes. A note is the one part of a
    // project nothing can regenerate, so SetNull rather than Cascade.
    await insertSection("sec1", "p1", 0);
    await db.exec(`
      INSERT INTO "ResearchNote" ("id", "content", "projectId", "sectionId")
      VALUES ('n1', 'written at 2am', 'p1', 'sec1');
    `);

    await db.exec(`DELETE FROM "ResearchSection" WHERE "id" = 'sec1'`);

    const notes = await db.query<{ id: string; sectionId: string | null }>(
      `SELECT "id", "sectionId" FROM "ResearchNote"`,
    );

    expect(notes.rows).toHaveLength(1);
    expect(notes.rows[0].sectionId).toBeNull();
  });

  it("drops its source assignments", async () => {
    // The opposite direction from a note, and correct: an assignment is a plan
    // about a section, so it is meaningless once the section is gone.
    await insertSection("sec1", "p1", 0);
    await db.exec(`INSERT INTO "_SectionSources" VALUES ('sec1', 's1')`);

    await db.exec(`DELETE FROM "ResearchSection" WHERE "id" = 'sec1'`);

    const links = await db.query(`SELECT * FROM "_SectionSources"`);

    expect(links.rows).toHaveLength(0);
  });

  it("drops the assignment when the source goes instead", async () => {
    await insertSection("sec1", "p1", 0);
    await db.exec(`INSERT INTO "_SectionSources" VALUES ('sec1', 's2')`);

    await db.exec(`DELETE FROM "ResearchSource" WHERE "id" = 's2'`);

    const links = await db.query(`SELECT * FROM "_SectionSources"`);

    expect(links.rows).toHaveLength(0);
    // Re-seeded for the tests after this one, since the row is shared.
    await db.exec(`INSERT INTO "ResearchSource" VALUES ('s2')`);
  });

  it("refuses the same source twice on one section", async () => {
    // The composite primary key on the join table. Assigning twice is a
    // double-submit, not a second assignment.
    await insertSection("sec1", "p1", 0);
    await db.exec(`INSERT INTO "_SectionSources" VALUES ('sec1', 's1')`);

    await expect(
      db.exec(`INSERT INTO "_SectionSources" VALUES ('sec1', 's1')`),
    ).rejects.toThrow(/duplicate key value|unique constraint/i);
  });
});

describe("cascade from the parents", () => {
  it("takes sections with the project", async () => {
    await insertSection("sec1", "p1", 0);

    await db.exec(`DELETE FROM "ResearchProject" WHERE "id" = 'p1'`);

    const rows = await db.query(`SELECT * FROM "ResearchSection"`);

    expect(rows.rows).toHaveLength(0);
    await db.exec(`INSERT INTO "ResearchProject" VALUES ('p1')`);
  });

  it("takes sections with the user, so account deletion is not blocked", async () => {
    // The exact failure Document.user once caused: a user relation that does
    // not cascade makes prisma.user.delete() impossible for anyone who ever
    // used the feature.
    await insertSection("sec1", "p1", 0, "u2");

    await db.exec(`DELETE FROM "User" WHERE "id" = 'u2'`);

    const rows = await db.query(`SELECT * FROM "ResearchSection"`);

    expect(rows.rows).toHaveLength(0);
    await db.exec(`INSERT INTO "User" VALUES ('u2')`);
  });
});
