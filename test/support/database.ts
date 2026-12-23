import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";

// The real schema, from the real migrations, in memory. The roles are the ones
// Supabase ships with; its other built-ins are stubbed where a test needs them.

const migrations = join(process.cwd(), "prisma/migrations");

export async function createDatabase(): Promise<PGlite> {
  const db = new PGlite();
  await db.exec("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;");

  for (const name of readdirSync(migrations).filter((entry) => /^\d/.test(entry)).sort()) {
    await db.exec(readFileSync(join(migrations, name, "migration.sql"), "utf8"));
  }

  return db;
}
