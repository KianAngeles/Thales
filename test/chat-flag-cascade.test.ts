import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// A flagged reply is kept "until the chat or the account is deleted" (Data &
// privacy copy). Deleting a chat, or "Clear chats", hard-deletes ChatSession
// rows, so the flag goes only if both links in the chain cascade:
// ChatReplyFlag -> ChatMessage -> ChatSession. Structural, like
// account-deletion-cascade.test.ts: the suite has no database, so the schema
// and the SQL that shipped are asserted instead.

const root = process.cwd();
const schema = readFileSync(join(root, "prisma/schema.prisma"), "utf8");
const migrationsDir = join(root, "prisma/migrations");
const allSql = readdirSync(migrationsDir)
  .map((name) => join(migrationsDir, name, "migration.sql"))
  .filter((path) => {
    try { readFileSync(path); return true; } catch { return false; }
  })
  .map((path) => readFileSync(path, "utf8"))
  .join("\n");

function modelBody(name: string) {
  const match = schema.match(new RegExp(`model ${name} \\{[\\s\\S]*?\\n\\}`));
  expect(match, `model ${name} not found`).not.toBeNull();
  return (match as RegExpMatchArray)[0];
}

describe("a flag goes when its chat goes", () => {
  it("ChatReplyFlag -> ChatMessage cascades in the schema", () => {
    expect(modelBody("ChatReplyFlag")).toMatch(
      /message\s+ChatMessage\s+@relation\(fields: \[messageId\][^)]*onDelete: Cascade/,
    );
  });

  it("ChatMessage -> ChatSession cascades in the schema", () => {
    expect(modelBody("ChatMessage")).toMatch(
      /session\s+ChatSession\s+@relation\(fields: \[sessionId\][^)]*onDelete: Cascade/,
    );
  });

  it("the shipped SQL declares both foreign keys ON DELETE CASCADE", () => {
    expect(allSql).toMatch(
      /ADD CONSTRAINT "ChatReplyFlag_messageId_fkey"[^;]*ON DELETE CASCADE/,
    );
    expect(allSql).toMatch(
      /ADD CONSTRAINT "ChatMessage_sessionId_fkey"[^;]*ON DELETE CASCADE/,
    );
  });
});
