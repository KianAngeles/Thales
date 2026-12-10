import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
  executeRaw: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("@/src/lib/db/client", () => ({
  prisma: {
    researchSource: { findMany: mocks.findMany },
    $executeRaw: mocks.executeRaw,
    $transaction: mocks.transaction,
  },
}));
vi.mock("@/src/features/documents/server/uploads", () => ({
  createPdfDocumentFromUpload: vi.fn(),
}));

import { reorderSources } from "@/src/features/research/server/sources";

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

type SourceQuery = { where: { projectId: string; userId: string; id: { in: string[] } } };
type Statement = { text: string; values: unknown[] };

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
  // Keep Prisma's statements lazy, then execute the server's entire batch in
  // Postgres. This exercises reorderSources against the migration's actual
  // unique index instead of testing a separately written reorder algorithm.
  // The current positions come from Postgres too, read the way the server
  // asks for them; the statements run are the exact text and parameters
  // Prisma would be handed.
  mocks.findMany.mockImplementation(async ({ where }: SourceQuery) =>
    (await db.query<{ id: string; position: number }>(
      `SELECT "id", "position" FROM "ResearchSource"
       WHERE "projectId" = $1 AND "userId" = $2 AND "id" = ANY($3::text[])`,
      [where.projectId, where.userId, where.id.in],
    )).rows,
  );
  mocks.executeRaw.mockImplementation((statement: Statement) => statement);
  mocks.transaction.mockImplementation((statements: Statement[]) =>
    db.transaction(async (tx) => {
      for (const { text, values } of statements) {
        await tx.query(text, values);
      }
    }),
  );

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

describe("source reordering against the unique position index", () => {
  async function positions() {
    const result = await db.query<{ id: string; position: number }>(
      `SELECT "id", "position" FROM "ResearchSource"
       WHERE "projectId" = 'p1' ORDER BY "position"`,
    );

    return result.rows;
  }

  beforeEach(async () => {
    await db.exec(insertSource({ id: "s1", position: 0 }));
    await db.exec(insertSource({ id: "s2", position: 1 }));
  });

  it("rejects a direct swap even inside a transaction", async () => {
    await expect(
      db.transaction(async (tx) => {
        await tx.exec(`UPDATE "ResearchSource" SET "position" = 0 WHERE "id" = 's2'`);
        await tx.exec(`UPDATE "ResearchSource" SET "position" = 1 WHERE "id" = 's1'`);
      }),
    ).rejects.toThrow('unique constraint "ResearchSource_projectId_position_key"');
  });

  it("persists a source moving up and back down through the server", async () => {
    await expect(reorderSources("u1", "p1", ["s2", "s1"])).resolves.toBe(true);
    expect(await positions()).toEqual([
      { id: "s2", position: 0 },
      { id: "s1", position: 1 },
    ]);

    await reorderSources("u1", "p1", ["s1", "s2"]);
    expect(await positions()).toEqual([
      { id: "s1", position: 0 },
      { id: "s2", position: 1 },
    ]);
  });

  it("renumbers a permutation with existing gaps contiguously", async () => {
    await db.exec(insertSource({ id: "s3", position: 4 }));

    await reorderSources("u1", "p1", ["s3", "s2", "s1"]);

    expect(await positions()).toEqual([
      { id: "s3", position: 0 },
      { id: "s2", position: 1 },
      { id: "s1", position: 2 },
    ]);
  });

  it("rolls back all positions if a stale order collides with an omitted source", async () => {
    const original = await positions();

    // s1 still holds zero: the final pass must fail after s2 was parked.
    await expect(reorderSources("u1", "p1", ["s2"])).rejects.toThrow(
      'unique constraint "ResearchSource_projectId_position_key"',
    );

    expect(await positions()).toEqual(original);
  });

  it.each([
    ["another-user", "p1"],
    ["u1", "another-project"],
  ])("does not change sources outside owner %s and project %s", async (userId, projectId) => {
    const original = await positions();

    await reorderSources(userId, projectId, ["s2", "s1"]);

    expect(await positions()).toEqual(original);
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
