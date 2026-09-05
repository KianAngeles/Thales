import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, afterAll, beforeEach, describe, expect, it } from "vitest";

// The hand-written SQL in the R2 migration, executed rather than read.
//
// No shadowDatabaseUrl is configured (roadmap.md §12, risk 13), so the
// migration history cannot be replayed and nothing verifies that it still
// reproduces the schema. This is the fallback that risk records, and
// testing.md §7 makes it the standing requirement for any phase adding SQL
// Prisma cannot see: two CHECK constraints and a trigger here, none of which
// `prisma validate` looks at.
//
// The statements come out of the migration file itself, not a copy pasted into
// this test. A copy would keep passing after the file it was copied from
// changed, which is the one failure a test like this must not have.

const MIGRATION =
  "prisma/migrations/20260905120000_add_research_source_and_note/migration.sql";

/**
 * The migration, minus the three `ALTER TYPE` statements.
 *
 * Those add values to enums created by earlier migrations. Replaying the whole
 * history is exactly what no shadow database can do, so this harness stands up
 * the few objects R2 references and runs R2's own DDL against them.
 */
function migrationSql() {
  return readFileSync(MIGRATION, "utf8").replace(
    /^ALTER TYPE "(?:DocumentOrigin|UsageFeature|ProgressEventType)"[^;]*;$/gm,
    "",
  );
}

let db: PGlite;

beforeAll(async () => {
  db = new PGlite();

  // Stubs for what R2 references and does not create. Only the columns the
  // migration's own foreign keys point at.
  await db.exec(`
    CREATE TYPE "AiProvider" AS ENUM ('GEMINI', 'GROQ', 'OPENROUTER');
    CREATE TABLE "User" ("id" TEXT PRIMARY KEY);
    CREATE TABLE "Document" ("id" TEXT PRIMARY KEY);
    CREATE TABLE "ResearchProject" ("id" TEXT PRIMARY KEY);
  `);

  await db.exec(migrationSql());
}, 60_000);

afterAll(async () => {
  await db?.close();
});

beforeEach(async () => {
  await db.exec(`
    DELETE FROM "ResearchNote";
    DELETE FROM "ResearchSource";
    DELETE FROM "Document";
    DELETE FROM "ResearchProject";
    DELETE FROM "User";
    INSERT INTO "User"("id") VALUES ('u1');
    INSERT INTO "ResearchProject"("id") VALUES ('p1');
    INSERT INTO "Document"("id") VALUES ('d1');
  `);
});

/**
 * Runs SQL expected to fail, and returns the constraint Postgres named.
 *
 * Naming it is the point. A naive harness passes vacuously here: unquoted
 * identifiers are folded to lower case, so `INSERT ... (documentId)` fails with
 * "column documentid does not exist" and a test asserting only "this throws"
 * goes green while the constraint it meant to exercise was never reached. Every
 * identifier below is quoted, and every rejection is matched to the object that
 * did the rejecting.
 */
async function rejection(sql: string): Promise<string> {
  try {
    await db.exec(sql);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }

  throw new Error("expected the statement to be rejected, and it succeeded");
}

function insertSource(
  values: Partial<{
    id: string;
    access: string;
    origin: string;
    externalSource: string | null;
    documentId: string | null;
    abstract: string | null;
    position: number;
  }> = {},
) {
  const row = {
    id: "s1",
    access: "METADATA_ONLY",
    origin: "UPLOAD",
    externalSource: null,
    documentId: null,
    abstract: null,
    position: 0,
    ...values,
  };
  const text = (value: string | null) =>
    value === null ? "NULL" : `'${value.replace(/'/g, "''")}'`;

  return `
    INSERT INTO "ResearchSource"
      ("id","title","access","origin","externalSource","documentId","abstract",
       "position","updatedAt","projectId","userId")
    VALUES
      (${text(row.id)}, 'A paper', ${text(row.access)}::"ResearchSourceAccess",
       ${text(row.origin)}::"ResearchSourceOrigin", ${text(row.externalSource)},
       ${text(row.documentId)}, ${text(row.abstract)}, ${row.position},
       NOW(), 'p1', 'u1');
  `;
}

describe("the migration applies at all", () => {
  it("creates both tables and every hand-written object", async () => {
    const objects = await db.query<{ name: string }>(`
      SELECT conname AS name FROM pg_constraint
      WHERE conname IN ('ResearchSource_origin_check', 'ResearchSource_access_check')
      UNION ALL
      SELECT tgname FROM pg_trigger WHERE tgname = 'ResearchSource_access_downgrade';
    `);

    expect(objects.rows.map((row) => row.name).sort()).toEqual([
      "ResearchSource_access_check",
      "ResearchSource_access_downgrade",
      "ResearchSource_origin_check",
    ]);
  });
});

describe("ResearchSource_origin_check", () => {
  it("accepts an upload with no external provenance", async () => {
    await expect(db.exec(insertSource({ origin: "UPLOAD" }))).resolves.toBeDefined();
  });

  it("accepts a manual entry with no external provenance", async () => {
    await expect(db.exec(insertSource({ origin: "MANUAL" }))).resolves.toBeDefined();
  });

  it("accepts a discovered source that names where it came from", async () => {
    await expect(
      db.exec(insertSource({ origin: "DISCOVERED", externalSource: "crossref" })),
    ).resolves.toBeDefined();
  });

  it("rejects a discovered source with no provenance", async () => {
    expect(await rejection(insertSource({ origin: "DISCOVERED" }))).toContain(
      "ResearchSource_origin_check",
    );
  });

  it("rejects an upload claiming external provenance", async () => {
    expect(
      await rejection(
        insertSource({ origin: "UPLOAD", externalSource: "crossref" }),
      ),
    ).toContain("ResearchSource_origin_check");
  });
});

describe("ResearchSource_access_check", () => {
  it("accepts metadata-only with no document", async () => {
    await expect(
      db.exec(insertSource({ access: "METADATA_ONLY" })),
    ).resolves.toBeDefined();
  });

  it("accepts abstract-only with no document", async () => {
    await expect(
      db.exec(insertSource({ access: "ABSTRACT_ONLY", abstract: "We surveyed..." })),
    ).resolves.toBeDefined();
  });

  it("accepts full text backed by a document", async () => {
    await expect(
      db.exec(insertSource({ access: "FULL_TEXT", documentId: "d1" })),
    ).resolves.toBeDefined();
  });

  it("rejects full text with no document", async () => {
    // The insert path stays strict: a caller writing FULL_TEXT with nothing
    // behind it has a bug, and the trigger deliberately does not paper over it.
    expect(await rejection(insertSource({ access: "FULL_TEXT" }))).toContain(
      "ResearchSource_access_check",
    );
  });
});

describe("the access downgrade trigger", () => {
  it("lets a document behind a full-text source be deleted", async () => {
    // The case that failed before the trigger existed. SET NULL is applied as
    // an UPDATE, and the row was then re-checked at FULL_TEXT with no document.
    await db.exec(insertSource({ access: "FULL_TEXT", documentId: "d1" }));

    await expect(
      db.exec(`DELETE FROM "Document" WHERE "id" = 'd1';`),
    ).resolves.toBeDefined();
  });

  it("leaves the source standing at METADATA_ONLY, citation intact", async () => {
    await db.exec(insertSource({ access: "FULL_TEXT", documentId: "d1" }));
    await db.exec(`DELETE FROM "Document" WHERE "id" = 'd1';`);

    const rows = await db.query<{
      access: string;
      title: string;
      documentId: string | null;
    }>(`SELECT "access", "title", "documentId" FROM "ResearchSource" WHERE "id" = 's1';`);

    // SetNull, not Cascade: the paper was still read and still belongs in the
    // reference list. What must not survive is the claim it is still readable.
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0].title).toBe("A paper");
    expect(rows.rows[0].documentId).toBeNull();
    expect(rows.rows[0].access).toBe("METADATA_ONLY");
  });

  it("downgrades a direct attempt to null the document as well", async () => {
    // Not only the referential action. Any UPDATE that would leave the row
    // violating the constraint is corrected instead.
    await db.exec(insertSource({ access: "FULL_TEXT", documentId: "d1" }));
    await db.exec(
      `UPDATE "ResearchSource" SET "documentId" = NULL WHERE "id" = 's1';`,
    );

    const rows = await db.query<{ access: string }>(
      `SELECT "access" FROM "ResearchSource" WHERE "id" = 's1';`,
    );

    expect(rows.rows[0].access).toBe("METADATA_ONLY");
  });

  it("leaves a source that still has its document alone", async () => {
    await db.exec(insertSource({ access: "FULL_TEXT", documentId: "d1" }));
    await db.exec(
      `UPDATE "ResearchSource" SET "title" = 'Renamed' WHERE "id" = 's1';`,
    );

    const rows = await db.query<{ access: string }>(
      `SELECT "access" FROM "ResearchSource" WHERE "id" = 's1';`,
    );

    expect(rows.rows[0].access).toBe("FULL_TEXT");
  });

  it("does not touch a source that was never full text", async () => {
    await db.exec(
      insertSource({ access: "ABSTRACT_ONLY", abstract: "We surveyed..." }),
    );
    await db.exec(
      `UPDATE "ResearchSource" SET "title" = 'Renamed' WHERE "id" = 's1';`,
    );

    const rows = await db.query<{ access: string }>(
      `SELECT "access" FROM "ResearchSource" WHERE "id" = 's1';`,
    );

    expect(rows.rows[0].access).toBe("ABSTRACT_ONLY");
  });
});

describe("deleting a document leaves notes and citations alone", () => {
  it("keeps the notes hanging off the source", async () => {
    await db.exec(insertSource({ access: "FULL_TEXT", documentId: "d1" }));
    await db.exec(`
      INSERT INTO "ResearchNote"
        ("id","content","kind","position","updatedAt","projectId","userId","sourceId")
      VALUES ('n1', 'A quotation.', 'QUOTE', 0, NOW(), 'p1', 'u1', 's1');
    `);

    await db.exec(`DELETE FROM "Document" WHERE "id" = 'd1';`);

    const notes = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM "ResearchNote";`,
    );

    expect(notes.rows[0].n).toBe(1);
  });
});
