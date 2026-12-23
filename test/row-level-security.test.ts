import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createDatabase } from "./support/database";

// Every migration, run in order. A new table without row level security fails
// here: add `ALTER TABLE "Name" ENABLE ROW LEVEL SECURITY;` to its migration.

let db: PGlite;

beforeAll(async () => { db = await createDatabase(); }, 60_000);
afterAll(() => db.close());

const tablesWithout = async () => (await db.query<{ relname: string }>(`
  SELECT relname FROM pg_class
  WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p') AND NOT relrowsecurity
  ORDER BY relname
`)).rows.map((row) => row.relname);

it("turns on row level security for every public table", async () => {
  expect((await db.query("SELECT 1 FROM pg_tables WHERE schemaname = 'public'")).rows.length).toBeGreaterThan(20);
  expect(await tablesWithout()).toEqual([]);
});

it("gives the public Supabase roles no permission on any table", async () => {
  const { rows } = await db.query(`
    SELECT relname, role FROM pg_class, unnest(ARRAY['anon', 'authenticated']) AS role
    WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p', 'v', 'm')
      AND has_table_privilege(role, pg_class.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
  `);
  expect(rows).toEqual([]);
});

it("guard: notices a later table that forgets it", async () => {
  await db.exec('CREATE TABLE "Forgotten" ("id" TEXT PRIMARY KEY)');
  expect(await tablesWithout()).toContain("Forgotten");
  await db.exec('DROP TABLE "Forgotten"');
});
