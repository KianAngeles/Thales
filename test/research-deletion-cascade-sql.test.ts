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

const R3_MIGRATION =
  "prisma/migrations/20260907090000_add_research_artifact_and_chat/migration.sql";

// R4's half of the same obligation (roadmap.md §2, item 2): account deletion
// relies on cascade, so a phase adding a model has to *verify* deletion still
// runs rather than edit anything. R4 adds two things in its way — a section
// table hanging off both User and ResearchProject, and a join table with foreign
// keys to sections and sources — and a note whose sectionId is SetNull, which
// like documentId means deletion performs an UPDATE on the way through.
const R4_MIGRATION =
  "prisma/migrations/20260919090000_add_research_section/migration.sql";

function r2Sql() {
  return readFileSync(R2_MIGRATION, "utf8").replace(
    /^ALTER TYPE "(?:DocumentOrigin|UsageFeature|ProgressEventType)"[^;]*;$/gm,
    "",
  );
}

function r3Sql() {
  return readFileSync(R3_MIGRATION, "utf8").replace(
    /^ALTER TYPE "(?:ChatSessionMode|UsageFeature|ProgressEventType)"[^;]*;$/gm,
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
    CREATE TABLE "ChatSession" (
      "id" TEXT PRIMARY KEY,
      "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT NOW()
    );
  `);

  await db.exec(r2Sql());
  await db.exec(r3Sql());
  // R4 needs no ALTER TYPE stripping: it adds no enum values, which is what
  // keeps its own migration a single file.
  await db.exec(readFileSync(R4_MIGRATION, "utf8"));
}, 60_000);

afterAll(async () => {
  await db?.close();
});

beforeEach(async () => {
  await db.exec(`
    DELETE FROM "_SectionSources";
    DELETE FROM "ResearchArtifact";
    DELETE FROM "ChatSession";
    DELETE FROM "ResearchNote";
    DELETE FROM "ResearchSection";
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

    INSERT INTO "ResearchArtifact"
      ("id","kind","content","model","sourceIds","updatedAt","projectId","userId")
    VALUES
      ('a1','THEME_MAP','{}'::jsonb,'groq-test',ARRAY['s1'],NOW(),'p1','u1'),
      ('a2','GAP_ANALYSIS','{}'::jsonb,'groq-test',ARRAY['s1'],NOW(),'p1','u1'),
      ('a3','THEME_MAP','{}'::jsonb,'groq-test',ARRAY[]::TEXT[],NOW(),'p2','u2');

    INSERT INTO "ChatSession"("id","userId","researchProjectId")
    VALUES ('c1','u1','p1'), ('c2','u1','p1'), ('c3','u2','p2');

    INSERT INTO "ResearchSection"
      ("id","slot","title","order","updatedAt","projectId","userId")
    VALUES
      ('sec1','introduction','Introduction',0,NOW(),'p1','u1'),
      ('sec2','rrl','Review of Related Literature',1,NOW(),'p1','u1'),
      ('sec3','introduction','Introduction',0,NOW(),'p2','u2');

    INSERT INTO "_SectionSources"("A","B")
    VALUES ('sec1','s1'), ('sec2','s1'), ('sec2','s2'), ('sec3','s3');
  `);

  // Filed under a section, so deletion has to perform the sectionId SET NULL on
  // its way through rather than only dropping rows.
  await db.exec(`UPDATE "ResearchNote" SET "sectionId" = 'sec2' WHERE "id" = 'n1';`);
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

  it("succeeds with an outline present, assignments and filed notes included", async () => {
    // R4's verification of obligation 2. Three things are new in the path: the
    // section rows themselves, the join table's foreign keys, and a note whose
    // sectionId is SetNull — which, like documentId, makes deletion an UPDATE
    // partway through rather than a pure cascade.
    await expect(
      db.exec(`DELETE FROM "User" WHERE "id" = 'u1';`),
    ).resolves.toBeDefined();
  });

  it("takes the sections and their assignments with it", async () => {
    await db.exec(`DELETE FROM "User" WHERE "id" = 'u1';`);

    expect(await count("ResearchSection", `"userId" = 'u1'`)).toBe(0);
    // Both ends of every assignment for u1 are gone, so no orphan row is left
    // pointing at a section that no longer exists.
    expect(await count("_SectionSources", `"A" IN ('sec1','sec2')`)).toBe(0);
  });

  it("leaves another student's outline standing", async () => {
    await db.exec(`DELETE FROM "User" WHERE "id" = 'u1';`);

    expect(await count("ResearchSection", `"userId" = 'u2'`)).toBe(1);
    expect(await count("_SectionSources", `"A" = 'sec3'`)).toBe(1);
  });
});

describe("deleting a section, mid-project", () => {
  it("keeps the note filed under it and clears the link", async () => {
    // The promise the delete confirmation makes to the student. A note is the
    // one part of a project nothing can regenerate.
    await db.exec(`DELETE FROM "ResearchSection" WHERE "id" = 'sec2';`);

    expect(await count("ResearchNote", `"id" = 'n1'`)).toBe(1);
    expect(await count("ResearchNote", `"id" = 'n1' AND "sectionId" IS NULL`)).toBe(
      1,
    );
  });

  it("drops only that section's assignments", async () => {
    await db.exec(`DELETE FROM "ResearchSection" WHERE "id" = 'sec2';`);

    expect(await count("_SectionSources", `"A" = 'sec2'`)).toBe(0);
    expect(await count("_SectionSources", `"A" = 'sec1'`)).toBe(1);
  });

  it("leaves the sources themselves alone", async () => {
    // Unassigning is not deleting. A source removed from the plan is still in
    // the library and still in the reference list.
    await db.exec(`DELETE FROM "ResearchSection" WHERE "id" = 'sec2';`);

    expect(await count("ResearchSource", `"id" IN ('s1','s2')`)).toBe(2);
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

describe("R3 artifacts and project chats", () => {
  it("go with the account", async () => {
    await db.exec(`DELETE FROM "User" WHERE "id" = 'u1';`);

    expect(await count("ResearchArtifact", `"userId" = 'u1'`)).toBe(0);
    expect(await count("ChatSession", `"userId" = 'u1'`)).toBe(0);
  });

  it("go with the project, before its documents are touched", async () => {
    // deleteStudyDataAction's order. Artifacts cascade from the project, so
    // they need no explicit delete — but that is a claim worth executing
    // rather than asserting, since it is the only thing keeping them out of
    // a deleted account's leftovers.
    await db.exec(`DELETE FROM "ResearchProject" WHERE "userId" = 'u1';`);

    expect(await count("ResearchArtifact", `"userId" = 'u1'`)).toBe(0);
    expect(await count("ChatSession", `"researchProjectId" = 'p1'`)).toBe(0);
    expect(await count("ChatSession", `"researchProjectId" = 'p2'`)).toBe(1);
  });

  it("leave another student's artifacts alone", async () => {
    await db.exec(`DELETE FROM "User" WHERE "id" = 'u1';`);

    expect(await count("ResearchArtifact", `"userId" = 'u2'`)).toBe(1);
  });

  it("survive a source being deleted, keeping the ids they were built from", async () => {
    // sourceIds is a text array rather than a relation precisely so a source
    // removed later leaves its id behind — which is what lets staleness say
    // "1 no longer in scope" instead of quietly forgetting it existed.
    await db.exec(`DELETE FROM "ResearchSource" WHERE "id" = 's1';`);

    const rows = await db.query<{ sourceIds: string[] }>(
      `SELECT "sourceIds" FROM "ResearchArtifact" WHERE "id" = 'a1';`,
    );

    expect(rows.rows[0].sourceIds).toEqual(["s1"]);
  });

  it("allow only one artifact of each kind per project", async () => {
    // @@unique([projectId, kind]) — regeneration overwrites rather than
    // accumulating history, the same one-per-parent rule Summary follows.
    await expect(
      db.exec(`
        INSERT INTO "ResearchArtifact"
          ("id","kind","content","model","updatedAt","projectId","userId")
        VALUES ('dup','THEME_MAP','{}'::jsonb,'m',NOW(),'p1','u1');
      `),
    ).rejects.toThrow();
  });
});
