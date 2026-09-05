import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

// R2-20's verification half, executed rather than reasoned about.
//
// Account deletion works by cascade from `User`. R2 put two things in its way
// that were not there when that was last checked: a CHECK constraint saying a
// FULL_TEXT source must have a document, and a BEFORE UPDATE trigger that
// rewrites `access` when `documentId` goes null. Both fire during deletion —
// the SetNull on `documentId` is an UPDATE — so "it cascades" is now a claim
// about their interaction, not just about foreign keys.
//
// The SQL comes out of the migration files themselves, per testing.md §7: a
// copy pasted in here would keep passing after the files changed.

const R2_MIGRATION =
  "prisma/migrations/20260905120000_add_research_source_and_note/migration.sql";

function r2Sql() {
  return readFileSync(R2_MIGRATION, "utf8").replace(
    /^ALTER TYPE "(?:DocumentOrigin|UsageFeature|ProgressEventType)"[^;]*;$/gm,
    "",
  );
}

let db: PGlite;

beforeAll(async () => {
  db = new PGlite();

  await db.exec(`
    CREATE TYPE "AiProvider" AS ENUM ('GEMINI', 'GROQ', 'OPENROUTER');
    CREATE TABLE "User" ("id" TEXT PRIMARY KEY);
    CREATE TABLE "Document" (
      "id" TEXT PRIMARY KEY,
      "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE
    );
    CREATE TABLE "ResearchProject" (
      "id" TEXT PRIMARY KEY,
      "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE
    );
  `);

  await db.exec(r2Sql());
}, 60_000);

afterAll(async () => {
  await db?.close();
});

beforeEach(async () => {
  await db.exec(`
    DELETE FROM "ResearchNote";
    DELETE FROM "ResearchSource";
    DELETE FROM "ResearchProject";
    DELETE FROM "Document";
    DELETE FROM "User";

    INSERT INTO "User"("id") VALUES ('u1'), ('u2');
    INSERT INTO "Document"("id","userId") VALUES ('d1','u1');
    INSERT INTO "ResearchProject"("id","userId") VALUES ('p1','u1'), ('p2','u2');

    INSERT INTO "ResearchSource"
      ("id","title","access","position","updatedAt","projectId","userId","documentId")
    VALUES
      ('s1','A read paper','FULL_TEXT',0,NOW(),'p1','u1','d1'),
      ('s2','A typed book','METADATA_ONLY',1,NOW(),'p1','u1',NULL),
      ('s3','Another user''s paper','METADATA_ONLY',0,NOW(),'p2','u2',NULL);

    INSERT INTO "ResearchNote"
      ("id","content","kind","position","updatedAt","projectId","userId","sourceId")
    VALUES
      ('n1','A quotation.','QUOTE',0,NOW(),'p1','u1','s1'),
      ('n2','A free-standing idea.','IDEA',1,NOW(),'p1','u1',NULL);
  `);
});

async function count(table: string, where = "TRUE") {
  const rows = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM "${table}" WHERE ${where};`,
  );

  return rows.rows[0].n;
}

describe("deleting the account", () => {
  it("succeeds with sources present, trigger and constraints live", async () => {
    // The failure this exists to catch: SET NULL on documentId is an UPDATE,
    // and before the trigger existed it left a FULL_TEXT row violating the
    // access CHECK and failed the delete outright.
    await expect(
      db.exec(`DELETE FROM "User" WHERE "id" = 'u1';`),
    ).resolves.toBeDefined();
  });

  it("takes the sources and notes with it", async () => {
    await db.exec(`DELETE FROM "User" WHERE "id" = 'u1';`);

    expect(await count("ResearchSource", `"userId" = 'u1'`)).toBe(0);
    expect(await count("ResearchNote", `"userId" = 'u1'`)).toBe(0);
    expect(await count("ResearchProject", `"userId" = 'u1'`)).toBe(0);
  });

  it("leaves another student's project untouched", async () => {
    await db.exec(`DELETE FROM "User" WHERE "id" = 'u1';`);

    expect(await count("ResearchSource", `"userId" = 'u2'`)).toBe(1);
    expect(await count("ResearchProject", `"userId" = 'u2'`)).toBe(1);
  });
});

describe("deleting study data, in the order the action uses", () => {
  // deleteStudyDataAction takes projects out before documents, so a source is
  // already gone by the time its document is. The ordering is load-bearing
  // now: reversed, every FULL_TEXT source would take the trigger path first.
  it("succeeds with projects deleted before documents", async () => {
    await db.exec(`DELETE FROM "ResearchProject" WHERE "userId" = 'u1';`);

    await expect(
      db.exec(`DELETE FROM "Document" WHERE "userId" = 'u1';`),
    ).resolves.toBeDefined();

    expect(await count("ResearchSource", `"userId" = 'u1'`)).toBe(0);
    expect(await count("ResearchNote", `"userId" = 'u1'`)).toBe(0);
  });

  it("survives the reverse order too, thanks to the trigger", async () => {
    // Not the order the action uses, but a raw delete or a future caller
    // might. Before the trigger this raised a check violation; now the source
    // is demoted and the citation stands.
    await expect(
      db.exec(`DELETE FROM "Document" WHERE "userId" = 'u1';`),
    ).resolves.toBeDefined();

    const rows = await db.query<{ access: string; documentId: string | null }>(
      `SELECT "access", "documentId" FROM "ResearchSource" WHERE "id" = 's1';`,
    );

    expect(rows.rows[0].access).toBe("METADATA_ONLY");
    expect(rows.rows[0].documentId).toBeNull();
  });
});

describe("deleting one source", () => {
  it("takes its notes and leaves the free-standing ones", async () => {
    await db.exec(`DELETE FROM "ResearchSource" WHERE "id" = 's1';`);

    expect(await count("ResearchNote", `"id" = 'n1'`)).toBe(0);
    expect(await count("ResearchNote", `"id" = 'n2'`)).toBe(1);
  });
});
