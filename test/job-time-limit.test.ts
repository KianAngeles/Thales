import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { installBindings } from "next/dist/build/swc/install-bindings";
import { getStaticInfoIncludingLayouts } from "next/dist/build/get-static-info-including-layouts";
import ts from "typescript";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// The host's limit for every page and route that can start an AI job, read from
// the source. A server action runs under the limit of the page it was called
// from, so a page counts as soon as anything it imports, or anything in the
// layouts around it, reaches a metered job.

const ROOT = process.cwd();
const LIMIT = 300;
const EXTENSIONS = ["", ".ts", ".tsx", ".js", ".mjs", "/index.ts", "/index.tsx"];
const METERED = new Set(["runMetered", "beginMeteredTurn"]);
const METER = path.join("src", "features", "usage", "server", "meter.ts");

// Next's own parser. Without it, its reader finds no values and says nothing.
beforeAll(async () => { await installBindings(); });

function parse(file: string) {
  return ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
}

/** The project's own files this one loads, static, re-exported or dynamic. Types don't count. */
function importsOf(root: string, file: string, source: ts.SourceFile) {
  const names: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause;
      const bindings = clause?.namedBindings;
      const typesOnly = clause && (clause.isTypeOnly ||
        (!clause.name && bindings && ts.isNamedImports(bindings) && bindings.elements.length > 0 && bindings.elements.every((element) => element.isTypeOnly)));
      if (!typesOnly) names.push(node.moduleSpecifier.text);
    } else if (ts.isExportDeclaration(node) && !node.isTypeOnly && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      names.push(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) {
      names.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return names.flatMap((name) => {
    const base = name.startsWith("@/") ? path.join(root, name.slice(2)) : name.startsWith(".") ? path.resolve(path.dirname(file), name) : null;
    const found = base && EXTENSIONS.map((extension) => base + extension).find((candidate) => /\.\w+$/.test(candidate) && existsSync(candidate));
    return found && /\.(tsx?|m?js)$/.test(found) ? [found] : [];
  });
}

/** The metered calls written in this file. */
function meteredCalls(source: ts.SourceFile) {
  const calls: ts.CallExpression[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && METERED.has(node.expression.text)) calls.push(node);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return calls;
}

function walk(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(directory, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

/** Every page and route under app/, with whether it can start a job and the limit Next will build it with. */
async function entries(root: string) {
  const appDir = path.join(root, "app");
  const files = walk(appDir);
  const known = new Map<string, { metered: boolean; imports: string[] }>();
  const read = (file: string) => {
    let entry = known.get(file);
    if (!entry) {
      const source = parse(file);
      entry = { metered: file !== path.join(root, METER) && meteredCalls(source).length > 0, imports: importsOf(root, file, source) };
      known.set(file, entry);
    }
    return entry;
  };
  const reaches = (starts: string[]) => {
    const seen = new Set<string>();
    const queue = [...starts];
    for (let file = queue.pop(); file; file = queue.pop()) {
      if (seen.has(file)) continue;
      seen.add(file);
      const { metered, imports } = read(file);
      if (metered) return true;
      queue.push(...imports);
    }
    return false;
  };

  return Promise.all(files.filter((file) => /^(page|route)\.tsx?$/.test(path.basename(file))).map(async (file) => {
    const isRoute = path.basename(file).startsWith("route.");
    // Layouts, loading and error screens and the like, from this folder up.
    const around = isRoute ? [] : files.filter((other) =>
      /^(layout|template|loading|error|not-found|default)\.tsx?$/.test(path.basename(other)) &&
      !path.relative(path.dirname(other), file).startsWith(".."));
    const name = path.relative(root, file).replaceAll("\\", "/");
    const info = await getStaticInfoIncludingLayouts({
      isInsideAppDir: true, pageExtensions: ["tsx", "ts"], pageFilePath: file, appDir, config: {}, isDev: false,
      page: `/${name.replace(/^app\//, "").replace(/\.tsx?$/, "")}`,
    } as never) as { maxDuration?: number; config?: { maxDuration?: number } };
    return { name, startsJobs: reaches([file, ...around]), limit: info.maxDuration ?? info.config?.maxDuration };
  }));
}

const missing = (all: Awaited<ReturnType<typeof entries>>) =>
  all.filter(({ startsJobs, limit }) => startsJobs && limit !== LIMIT).map(({ name }) => name).sort();

describe("the host's limit", () => {
  it("is set on every page and route that can start an AI job", async () => {
    const all = await entries(ROOT);
    const starting = all.filter(({ startsJobs }) => startsJobs).map(({ name }) => name);

    expect(missing(all)).toEqual([]);
    // The walk really gets there: through a page's own form, the layout's small
    // window, and a route.
    expect(starting).toEqual(expect.arrayContaining([
      "app/(app)/documents/[documentId]/page.tsx", "app/(app)/settings/page.tsx",
      "app/(app)/research/[projectId]/page.tsx", "app/api/research/messages/route.ts", "app/api/study-partner/messages/route.ts",
    ]));
    expect(starting).not.toContain("app/api/health/db/route.ts");
  }, 60_000);

  it.each([
    "app/(app)/library/page.tsx",
    "app/api/research/search/route.ts", "app/api/research/import/route.ts",
    "app/api/research/chat-papers/import/route.ts", "app/api/research/chat-papers/more/route.ts",
    "app/api/uploads/close/route.ts", "app/api/export/route.ts",
    "app/api/documents/[documentId]/export/route.ts", "app/api/research/[projectId]/export/route.ts",
  ])("is set for long work without an AI too: %s", async (name) => {
    expect((await entries(ROOT)).find((entry) => entry.name === name)?.limit).toBe(LIMIT);
  }, 60_000);

  describe("in a made-up app", () => {
    const roots: string[] = [];
    afterAll(() => { for (const root of roots) rmSync(root, { recursive: true, force: true }); });

    function app(files: Record<string, string>) {
      const root = mkdtempSync(path.join(tmpdir(), "job-limit-"));
      roots.push(root);
      const job = { "src/job.ts": `"use server";\nexport async function job() { await runMetered({}, async () => 1); }\n`, "src/button.tsx": `import { job } from "@/src/job";\nexport const Button = () => <button formAction={job} />;\n` };
      for (const [name, text] of Object.entries({ ...job, ...files })) {
        mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
        writeFileSync(path.join(root, name), text);
      }
      return entries(root).then(missing);
    }
    const page = (body: string) => `${body}\nexport default function Page() { return null; }\n`;
    const button = `import { Button } from "@/src/button";\nvoid Button;`;

    it("is missed by a new page, a new route, a page under a layout with a job, and one that loads it late", async () => {
      expect(await app({
        "app/new/page.tsx": page(button),
        "app/api/new/route.ts": `import { job } from "@/src/job";\nexport async function POST() { await job(); }\n`,
        "app/shell/layout.tsx": page(button),
        "app/shell/deep/page.tsx": page(""),
        "app/late/page.tsx": page(`void import("../../src/button");`),
        "app/plain/page.tsx": page(`import type { job } from "@/src/job";\nexport type Job = typeof job;`),
      })).toEqual(["app/api/new/route.ts", "app/late/page.tsx", "app/new/page.tsx", "app/shell/deep/page.tsx"]);
    });

    it("is taken from a layout by a page, never by a route, and only as a written number", async () => {
      expect(await app({
        "app/(app)/layout.tsx": page("export const maxDuration = 300;"),
        "app/(app)/new/page.tsx": page(button),
        "app/(app)/short/page.tsx": page(`${button}\nexport const maxDuration = 60;`),
        "app/(app)/api/route.ts": `import { job } from "@/src/job";\nexport async function POST() { await job(); }\n`,
        "app/own/page.tsx": page(`${button}\nexport const maxDuration = 300;`),
      })).toEqual(["app/(app)/api/route.ts", "app/(app)/short/page.tsx"]);
    });
  });
});

it("every job counts its time from the start of the student's request", () => {
  const files = [path.join(ROOT, "src"), path.join(ROOT, "app")].flatMap(walk).filter((file) => /\.tsx?$/.test(file) && file !== path.join(ROOT, METER));
  const calls = files.flatMap((file) => {
    const text = readFileSync(file, "utf8");
    if (![...METERED].some((name) => text.includes(name))) return [];
    const source = parse(file);
    return meteredCalls(source).map((call) => {
      const argument = call.arguments[0]!;
      // An input built just before is as good as one written in the call.
      const written = ts.isIdentifier(argument)
        ? text.match(new RegExp(`const ${argument.text} = \\{[\\s\\S]*?\\n +\\};`))?.[0] ?? ""
        : argument.getText();
      return { file: path.relative(ROOT, file), counts: /\bstartedAt\b/.test(written) };
    });
  });
  expect(calls.length).toBeGreaterThan(15);
  expect(calls.filter(({ counts }) => !counts)).toEqual([]);

  // And that start is the first thing an action or a route does, before sign-in.
  const starts = files.flatMap((file) => {
    const text = readFileSync(file, "utf8");
    return [...text.matchAll(/const (?:startedAt|requestedAt) = Date\.now\(\);\r?\n(.*)/g)].map((match) => ({ file, next: match[1]! }));
  });
  expect(starts.length).toBeGreaterThan(15);
  for (const { next } of starts) expect(next).toMatch(/await require(OnboardedAppUser|ApiUser)\(/);
});
