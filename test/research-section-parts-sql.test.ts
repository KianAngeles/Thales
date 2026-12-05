import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";

// The parts migration (research piece 2a), executed rather than read —
// testing.md §7.
//
// Every existing section becomes the "Chapter opening" part of a new chapter
// row inserted above it (docs/superpowers/specs/2026-12-04-research-chat-
// workspace-design.md §2, "Calls made during the builder check"). The section
// keeps its row, so what the student wrote, what the model wrote and the
// provenance facts the AI-use appendix is built from cannot move or be
// re-stamped. What is load-bearing, and invisible to Prisma:
//
// - No existing row's id, student text, AI text, aiFirstUsedAt,
//   aiStrongestMode, aiContentMode, aiPackSourceIds, notes or source
//   assignments change. Asserted column by column against a snapshot.
// - The provenance trigger does not get a say. A legacy row with AI text but
//   no aiFirstUsedAt would be stamped "now" by any UPDATE the trigger saw, and
//   its high-water mark raised; the migration disables the trigger for its own
//   writes so neither happens.
// - Orders stay contiguous from 0 and every chapter is followed by its part,
//   under @@unique([projectId, order]), which is not deferrable.
// - The down migration puts every row back exactly as it was, and refuses to
//   run once a part-level change has been made rather than losing it.

const MIGRATIONS = [
  "prisma/migrations/20260919090000_add_research_section/migration.sql",
  "prisma/migrations/20261009090000_add_research_section_draft/migration.sql",
  "prisma/migrations/20261010090000_add_research_draft_provenance/migration.sql",
];
const PARTS_DIR = "prisma/migrations/20261205090000_research_section_parts/";
const UP = () => readFileSync(PARTS_DIR + "migration.sql", "utf8");
const DOWN = () => readFileSync(PARTS_DIR + "down.sql", "utf8");

// A TIMESTAMP(3) column holds no zone; node-postgres reads it as local time,
// so the expected values are built the same way.
const AI_FIRST_USED = "2026-10-01T08:00:00";

let db: PGlite;

type Row = Record<string, unknown> & {
  id: string;
  order: number;
  title: string;
  slot: string;
  parentId?: string | null;
};

async function sectionsInOrder(projectId: string): Promise<Row[]> {
  const { rows } = await db.query<Row>(
    `SELECT * FROM "ResearchSection" WHERE "projectId" = $1 ORDER BY "order"`,
    [projectId],
  );
  return rows;
}

async function allSections(): Promise<Row[]> {
  const { rows } = await db.query<Row>(`SELECT * FROM "ResearchSection" ORDER BY "id"`);
  return rows;
}

async function applyPartsMigration() {
  await db.exec(`BEGIN;\n${UP()}\nCOMMIT;`);
}

async function applyDownMigration() {
  await db.exec(`BEGIN;\n${DOWN()}\nCOMMIT;`);
}

async function noteSectionId(noteId: string) {
  const { rows } = await db.query<{ sectionId: string | null }>(
    `SELECT "sectionId" FROM "ResearchNote" WHERE "id" = $1`,
    [noteId],
  );
  return rows[0]?.sectionId;
}

async function assignedSourceIds(sectionId: string) {
  const { rows } = await db.query<{ B: string }>(
    `SELECT "B" FROM "_SectionSources" WHERE "A" = $1 ORDER BY "B"`,
    [sectionId],
  );
  return rows.map((row) => row.B);
}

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
    INSERT INTO "User" VALUES ('u1'), ('u2');
    INSERT INTO "ResearchProject" VALUES ('p1'), ('p2');
    INSERT INTO "ResearchSource" VALUES ('s1'), ('s2');
  `);

  for (const file of MIGRATIONS) {
    await db.exec(`BEGIN;\n${readFileSync(file, "utf8")}\nCOMMIT;`);
  }

  // Seeded with the trigger off so every provenance value is exactly what a
  // real row could hold, including a legacy row the trigger would rewrite.
  await db.exec(`
    ALTER TABLE "ResearchSection" DISABLE TRIGGER "ResearchSection_ai_provenance";
    INSERT INTO "ResearchSection"
      ("id", "slot", "title", "order", "projectId", "userId", "updatedAt", "createdAt",
       "studentContent", "aiContent", "aiFirstUsedAt", "aiContentMode", "aiStrongestMode",
       "aiPackSourceIds", "assistMode", "brief", "briefEditedAt", "generationCount", "wordTarget")
    VALUES
      ('secA', 'introduction', 'Introduction', 0, 'p1', 'u1', '2026-11-02 10:00:00', '2026-09-20 09:00:00',
       'mine', 'ai [@s1]', '${AI_FIRST_USED.replace("T", " ")}', 'DRAFT', 'DRAFT',
       ARRAY['s1'], 'STRUCTURE', '{"purpose":"Open the study"}', '2026-10-03 12:00:00', 2, 1500),
      ('secB', 'rrl', 'Review of Related Literature', 1, 'p1', 'u1', '2026-11-02 10:00:00', '2026-09-20 09:00:00',
       '', '', NULL, NULL, NULL, ARRAY[]::TEXT[], 'COACH', NULL, NULL, 0, 3000),
      ('secC', 'methodology', 'Research Methodology', 2, 'p1', 'u1', '2026-11-02 10:00:00', '2026-09-20 09:00:00',
       'my method', 'legacy ai text', NULL, 'DRAFT', 'STRUCTURE', ARRAY[]::TEXT[], 'DRAFT', NULL, NULL, 1, NULL),
      ('secD', 'introduction', 'Introduction', 0, 'p2', 'u2', '2026-11-02 10:00:00', '2026-09-20 09:00:00',
       'other user', '', NULL, NULL, NULL, ARRAY[]::TEXT[], 'COACH', NULL, NULL, 0, NULL);
    ALTER TABLE "ResearchSection" ENABLE TRIGGER "ResearchSection_ai_provenance";
    INSERT INTO "ResearchNote" ("id", "content", "projectId", "sectionId") VALUES
      ('note1', 'filed', 'p1', 'secA'),
      ('note2', 'loose', 'p1', NULL);
    INSERT INTO "_SectionSources" ("A", "B") VALUES ('secA', 's1'), ('secC', 's2');
  `);
}, 60_000);

describe("the parts migration", () => {
  it("turns each existing section into a 'Chapter opening' part under a new chapter, keeping its id and content", async () => {
    await applyPartsMigration();

    const rows = await sectionsInOrder("p1");
    expect(rows.map((r) => [r.order, r.parentId === null ? "chapter" : "part", r.title, r.slot])).toEqual([
      [0, "chapter", "Introduction", "introduction"],
      [1, "part", "Chapter opening", "opening"],
      [2, "chapter", "Review of Related Literature", "rrl"],
      [3, "part", "Chapter opening", "opening"],
      [4, "chapter", "Research Methodology", "methodology"],
      [5, "part", "Chapter opening", "opening"],
    ]);

    const a = rows[1];
    expect(a.id).toBe("secA");
    expect(a.parentId).toBe(rows[0].id);
    expect([a.studentContent, a.aiContent]).toEqual(["mine", "ai [@s1]"]);
    expect(a.aiFirstUsedAt).toEqual(new Date(AI_FIRST_USED));
    expect(await noteSectionId("note1")).toBe("secA");
    expect(await noteSectionId("note2")).toBeNull();
    expect(await assignedSourceIds("secA")).toEqual(["s1"]);
    expect(await assignedSourceIds("secC")).toEqual(["s2"]);
    expect(await assignedSourceIds(rows[0].id)).toEqual([]);
  });

  it("changes nothing on an existing row except its place, its title, its slot and the brief that moves to the chapter", async () => {
    const before = await allSections();
    await applyPartsMigration();
    const after = new Map((await allSections()).map((row) => [row.id, row]));

    const moved = ["order", "title", "slot", "brief", "briefEditedAt", "generationCount"];
    for (const original of before) {
      const now = after.get(original.id)!;
      expect(now, original.id).toBeDefined();
      for (const [column, value] of Object.entries(original)) {
        if (!moved.includes(column)) expect(now[column], original.id + "." + column).toEqual(value);
      }
      expect(now.format).toBeNull();
    }
  });

  it("leaves a legacy row's missing aiFirstUsedAt and its high-water mark alone (the trigger does not see the migration)", async () => {
    await applyPartsMigration();
    const c = (await allSections()).find((row) => row.id === "secC")!;

    expect(c.aiFirstUsedAt).toBeNull();
    expect(c.aiStrongestMode).toBe("STRUCTURE");
    expect(c.aiContentMode).toBe("DRAFT");
  });

  it("copies brief, briefEditedAt, generationCount and wordTarget onto the new chapter row", async () => {
    await applyPartsMigration();
    const [chapter, opening] = await sectionsInOrder("p1");

    expect(chapter.brief).toEqual({ purpose: "Open the study" });
    expect(chapter.briefEditedAt).toEqual(new Date("2026-10-03T12:00:00"));
    expect(chapter.generationCount).toBe(2);
    expect(chapter.wordTarget).toBe(1500);
    expect([chapter.projectId, chapter.userId]).toEqual(["p1", "u1"]);
    // The brief lives on the chapter; the opening inherits it as context.
    expect([opening.brief, opening.briefEditedAt, opening.generationCount]).toEqual([null, null, 0]);
    expect(opening.wordTarget).toBe(1500);
  });

  it("gives chapter rows no writing, no provenance and a cuid-shaped id", async () => {
    await applyPartsMigration();
    const chapters = (await allSections()).filter((row) => row.parentId === null);

    expect(chapters).toHaveLength(4);
    for (const chapter of chapters) {
      expect(chapter.id).toMatch(/^c[a-z0-9]{24}$/);
      expect([chapter.studentContent, chapter.aiContent]).toEqual(["", ""]);
      expect([chapter.aiFirstUsedAt, chapter.aiContentMode, chapter.aiStrongestMode]).toEqual([null, null, null]);
      expect(chapter.aiPackSourceIds).toEqual([]);
      expect(chapter.assistMode).toBe("COACH");
    }
  });

  it("numbers each project on its own and keeps the other owner's rows theirs", async () => {
    await applyPartsMigration();
    const rows = await sectionsInOrder("p2");

    expect(rows.map((r) => [r.order, r.userId, r.parentId === null ? "chapter" : "part"])).toEqual([
      [0, "u2", "chapter"],
      [1, "u2", "part"],
    ]);
    expect(rows[1].id).toBe("secD");
  });

  it("refuses to delete a chapter row that still has parts (Restrict)", async () => {
    await applyPartsMigration();
    const [chapter] = await sectionsInOrder("p1");

    await expect(db.exec(`DELETE FROM "ResearchSection" WHERE "id" = '${chapter.id}'`)).rejects.toThrow();
    expect(await sectionsInOrder("p1")).toHaveLength(6);
  });

  it("still lets the trigger stamp a part's first AI text afterwards", async () => {
    await applyPartsMigration();
    await db.exec(`UPDATE "ResearchSection" SET "aiContent" = 'new', "aiContentMode" = 'STRUCTURE' WHERE "id" = 'secB'`);
    const b = (await allSections()).find((row) => row.id === "secB")!;

    expect(b.aiFirstUsedAt).toBeInstanceOf(Date);
    expect(b.aiStrongestMode).toBe("STRUCTURE");
  });
});

describe("the down migration", () => {
  it("restores the original rows, titles, slots and orders", async () => {
    const before = await allSections();
    await applyPartsMigration();
    await applyDownMigration();

    expect(await allSections()).toEqual(before);
    expect(await noteSectionId("note1")).toBe("secA");
    expect(await assignedSourceIds("secA")).toEqual(["s1"]);
    const { rows } = await db.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_name = 'ResearchSection' AND column_name IN ('parentId', 'format')`,
    );
    expect(rows).toEqual([]);
  });

  it("carries a chapter brief regenerated after the migration back to the section", async () => {
    await applyPartsMigration();
    const [chapter] = await sectionsInOrder("p1");
    await db.exec(`UPDATE "ResearchSection" SET "brief" = '{"purpose":"New"}', "generationCount" = 3 WHERE "id" = '${chapter.id}'`);
    await applyDownMigration();
    const a = (await allSections()).find((row) => row.id === "secA")!;

    expect([a.brief, a.generationCount, a.title, a.slot, a.order]).toEqual([{ purpose: "New" }, 3, "Introduction", "introduction", 0]);
  });

  it.each([
    ["a part was added", `INSERT INTO "ResearchSection" ("id", "slot", "title", "order", "projectId", "userId", "updatedAt", "parentId")
       SELECT 'extra', 'significance', 'Significance of the Study', 6, 'p1', 'u1', CURRENT_TIMESTAMP, "parentId" FROM "ResearchSection" WHERE "id" = 'secA'`],
    ["an opening was renamed", `UPDATE "ResearchSection" SET "title" = 'Overview' WHERE "id" = 'secA'`],
    ["a format was chosen", `UPDATE "ResearchSection" SET "format" = 'funnel' WHERE "id" = 'secA'`],
  ])("refuses to run, changing nothing, once %s", async (_label, change) => {
    await applyPartsMigration();
    await db.exec(change);
    const migrated = await allSections();

    await expect(applyDownMigration()).rejects.toThrow(/part-level/);
    await db.exec("ROLLBACK;").catch(() => undefined);
    expect(await allSections()).toEqual(migrated);
  });
});
