import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// A `"use server"` module may export only async functions.
//
// Next enforces this at build time — "Only async functions are allowed to be
// exported in a 'use server' file" — and nothing earlier does: `tsc` and
// ESLint both pass a constant or a sync helper exported beside the actions,
// and the dev server then refuses to start. It has happened twice, most
// recently `MAX_BATCH_WAIT_SECONDS` in `actions/source-cards.ts`. Types are
// erased at build and are fine; anything that survives to runtime is not.
//
// This reads the source rather than running the compiler, so it catches the
// mistake in the suite CI already runs, seconds after it is written.

const ROOTS = ["src", "app"];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);

    if (entry.isDirectory()) {
      return entry.name === "node_modules" || entry.name.startsWith(".")
        ? []
        : sourceFiles(full);
    }

    return /\.(ts|tsx|js|jsx|mjs)$/.test(entry.name) ? [full] : [];
  });
}

/** The directive has to be the first statement; comments may precede it. */
export function isFileLevelUseServer(source: string): boolean {
  const body = source
    .replace(/^﻿/, "")
    .replace(/^(?:\s*(?:\/\/[^\n]*\n|\/\*[\s\S]*?\*\/))*\s*/, "");

  return /^["']use server["']/.test(body);
}

const ALLOWED = [
  /^export\s+async\s+function\b/,
  /^export\s+default\s+async\s+function\b/,
  /^export\s+type\b/,
  /^export\s+interface\b/,
];

/** Every export line that would still exist at runtime and is not an async function. */
export function runtimeNonAsyncExports(source: string): string[] {
  return source
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith("export "))
    .filter((line) => !ALLOWED.some((pattern) => pattern.test(line)))
    .filter((line) => {
      // `export { type A, type B }` is type-only; any other name is a runtime re-export.
      const names = /^export\s*\{([^}]*)\}/.exec(line)?.[1];

      return names === undefined
        ? true
        : !names.split(",").every((name) => !name.trim() || /^\s*type\s+/.test(name));
    });
}

describe('"use server" modules', () => {
  const serverFiles = ROOTS.flatMap(sourceFiles).filter((file) =>
    isFileLevelUseServer(readFileSync(file, "utf8")),
  );

  it("are found at all, so an empty scan cannot pass vacuously", () => {
    expect(serverFiles.length).toBeGreaterThan(10);
  });

  it("export nothing at runtime but async functions", () => {
    const offending = serverFiles.flatMap((file) =>
      runtimeNonAsyncExports(readFileSync(file, "utf8")).map(
        (line) => `${file.replace(/\\/g, "/")}: ${line}`,
      ),
    );

    expect(offending).toEqual([]);
  });

  it("would have caught the exports that broke the build", () => {
    const broken = [
      '"use server";',
      "export async function planAction() {}",
      "export type Result = { ok: boolean };",
      "export { type Result as Alias };",
      "export const MAX_BATCH_WAIT_SECONDS = 180;",
      "export function countQualifying() { return 0; }",
      "export { helper };",
      "export class Thing {}",
    ].join("\n");

    expect(isFileLevelUseServer(broken)).toBe(true);
    expect(runtimeNonAsyncExports(broken)).toEqual([
      "export const MAX_BATCH_WAIT_SECONDS = 180;",
      "export function countQualifying() { return 0; }",
      "export { helper };",
      "export class Thing {}",
    ]);
  });

  it("does not mistake a file that only mentions the directive for one", () => {
    expect(isFileLevelUseServer('import x from "y";\nconst note = "use server";')).toBe(false);
    expect(isFileLevelUseServer('// comment\n/* block */\n"use server";\n')).toBe(true);
  });
});
