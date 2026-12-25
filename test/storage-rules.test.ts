import { existsSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { maxPdfUploadBytes } from "@/src/lib/storage/pdf-rules";

// supabase/storage.sql, run against stand-ins for the parts of Supabase Storage
// it touches. Supabase itself enforces the bucket's size and type limits.

const FILE = "supabase/storage.sql";
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
let db: PGlite;
/** What a student could do directly with the old rules: add a file, then delete it. */
let before: unknown[];

const add = (folder: string, bucket = "documents") =>
  `INSERT INTO storage.objects VALUES ('${bucket}', '${folder}/paper.pdf')`;

async function as(user: string | null, sql: string) {
  await db.exec(`SET ROLE ${user ? "authenticated" : "anon"}; SET test.uid = '${user ?? ""}';`);
  try {
    return (await db.query(sql)).affectedRows ?? 0;
  } catch (error) {
    return String(error).includes("row-level security") ? "refused" : String(error);
  } finally {
    await db.exec("RESET ROLE");
  }
}

const STORAGE = `
    CREATE ROLE anon; CREATE ROLE authenticated;
    CREATE SCHEMA auth; CREATE SCHEMA storage;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
    CREATE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql IMMUTABLE AS
      $$ SELECT (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
    CREATE TABLE storage.buckets (id text PRIMARY KEY, name text NOT NULL, public boolean DEFAULT true, file_size_limit bigint, allowed_mime_types text[]);
    CREATE TABLE storage.objects (bucket_id text, name text);
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    GRANT USAGE ON SCHEMA auth, storage TO anon, authenticated;
    GRANT ALL ON storage.objects TO anon, authenticated;
`;

/** What this file set up before uploads went through one-time addresses. */
const OLD_RULES = `
  CREATE POLICY "Users can upload their own document files" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'documents' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text);
  CREATE POLICY "Users can view their own document uploads" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'documents' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text);
  CREATE POLICY "Users can delete their own document uploads" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'documents' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text);
`;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(STORAGE);
  await db.exec(OLD_RULES);
  before = [await as(A, add(A)), await as(A, "DELETE FROM storage.objects")];
  if (existsSync(FILE)) {
    // Twice: running it again on a project that already has the rules is safe.
    await db.exec(readFileSync(FILE, "utf8"));
    await db.exec(readFileSync(FILE, "utf8"));
  }
}, 60_000);
afterAll(() => db.close());

it("makes one private bucket for PDFs up to 20 MB, the app's own limit", async () => {
  expect((await db.query("SELECT * FROM storage.buckets")).rows).toEqual([
    { id: "documents", name: "documents", public: false, file_size_limit: 20_971_520, allowed_mime_types: ["application/pdf"] },
  ]);
  expect(maxPdfUploadBytes).toBe(20_971_520);
});

describe("a student's files", () => {
  it("can be read by that student only, and added, changed or deleted by nobody directly", async () => {
    expect(before).toEqual([1, 1]);
    // The server's key skips these rules, as the table's owner does here.
    await db.exec(add(A));
    const names = async (user: string | null) => {
      await db.exec(`SET ROLE ${user ? "authenticated" : "anon"}; SET test.uid = '${user ?? ""}';`);
      const { rows } = await db.query("SELECT name FROM storage.objects");
      await db.exec("RESET ROLE");
      return rows;
    };
    expect([await names(A), await names(B), await names(null)]).toEqual([[{ name: `${A}/paper.pdf` }], [], []]);

    for (const user of [A, B, null]) {
      expect(await as(user, add(A))).toBe("refused");
      expect(await as(user, add(A, "other"))).toBe("refused");
      expect(await as(user, "UPDATE storage.objects SET name = 'x'")).toBe(0);
      expect(await as(user, "DELETE FROM storage.objects")).toBe(0);
    }
    expect(await names(A)).toHaveLength(1);
  });
});
