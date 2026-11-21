import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

it("keeps every research client import, including DTOs, out of server modules", () => {
  const folder = "src/features/research/ui";
  const violations: string[] = [];
  for (const name of readdirSync(folder).filter((name) => /\.tsx?$/.test(name))) {
    const source = ts.createSourceFile(name, readFileSync(join(folder, name), "utf8"), ts.ScriptTarget.Latest, true);
    if (!source.statements.some((node) => ts.isExpressionStatement(node) && ts.isStringLiteral(node.expression) && node.expression.text === "use client")) continue;
    for (const node of source.statements) {
      if (!ts.isImportDeclaration(node) || !ts.isStringLiteral(node.moduleSpecifier)) continue;
      if (/^@\/src\/(features\/[^/]+\/server\/|server\/|lib\/db\/|lib\/config\/env)/.test(node.moduleSpecifier.text)) {
        violations.push(`${name}: ${node.moduleSpecifier.text}`);
      }
    }
  }
  expect(violations).toEqual([]);
});
