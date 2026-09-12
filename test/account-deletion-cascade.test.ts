import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Risk 6 in docs/research/roadmap.md §12, made checkable.
//
// `deleteAccountAction` is one owner-scoped `prisma.user.deleteMany()` and no
// per-model delete sweep. That
// works only while every table hanging off `User` cascades — and this has
// already failed once in this codebase: `Document.user` did not cascade, which
// made account deletion impossible for every user who had ever uploaded
// anything, and went unnoticed until someone tried it.
//
// Structural rather than behavioural on purpose. The suite has no database, so
// the closest honest verification is that the schema and the migration both
// still declare the cascade the delete depends on. Asserting it over *every*
// user relation rather than just Research is the point: the next model added
// without one should fail here, not in production.

const schema = readFileSync(join(process.cwd(), "prisma/schema.prisma"), "utf8");

describe("every table owned by a user cascades from it", () => {
  const relations = schema
    .split(/\r?\n/)
    .map((line, index) => ({ line: line.trim(), number: index + 1 }))
    .filter((entry) => /^user\s+User\s+@relation\(/.test(entry.line));

  it("finds the user relations at all", () => {
    // Guards the test itself: a schema reformat that broke the pattern above
    // would otherwise turn this whole file into a silent no-op.
    expect(relations.length).toBeGreaterThanOrEqual(11);
  });

  it.each(relations)(
    "cascades the relation on line $number",
    ({ line, number }) => {
      expect(
        line,
        `prisma/schema.prisma:${number} does not cascade. prisma.user.deleteMany() — the Data & privacy account delete — will fail for any user with a row in this table.`,
      ).toContain("onDelete: Cascade");
    },
  );
});

describe("the ResearchProject migration", () => {
  // The schema is what Prisma believes; the migration is what the database was
  // actually given. Risk 4 in §12 is that the two drift — a constraint was
  // lost that way once already — so R0's cascade is asserted against the SQL
  // that shipped, not only against the model.
  const migrationsDir = join(process.cwd(), "prisma/migrations");
  const researchMigration = readdirSync(migrationsDir).find((name) =>
    name.endsWith("_add_research_project"),
  );

  it("exists", () => {
    expect(researchMigration).toBeDefined();
  });

  it("declares the foreign key to User as ON DELETE CASCADE", () => {
    const sql = readFileSync(
      join(migrationsDir, researchMigration as string, "migration.sql"),
      "utf8",
    );

    expect(sql).toMatch(
      /ALTER TABLE "ResearchProject" ADD CONSTRAINT "ResearchProject_userId_fkey"[\s\S]*?ON DELETE CASCADE/,
    );
  });
});
