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
const QUICK = [
  "app/(auth)/login/page.tsx", "app/(auth)/onboarding/page.tsx", "app/(auth)/signup/page.tsx",
  "app/(legal)/privacy/page.tsx", "app/(legal)/terms/page.tsx",
  "app/api/auth/callback/route.ts", "app/api/auth/google/link/route.ts", "app/api/auth/google/route.ts",
  "app/api/csp-report/route.ts", "app/api/errors/client/route.ts", "app/api/health/db/route.ts", "app/api/reports/route.ts",
  "app/api/research/messages/quote/route.ts", "app/api/study-partner/widget/route.ts",
  "app/api/uploads/documents/[documentId]/file/route.ts", "app/api/usage/route.ts", "app/page.tsx",
];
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

/** Is this name one of the meter's own, and not only its type? */
function namesTheMeter(node: ts.Node) {
  return ts.isIdentifier(node) && METERED.has(node.text) && !ts.isTypeQueryNode(node.parent) &&
    !ts.findAncestor(node, (parent) => (ts.isImportClause(parent) && parent.isTypeOnly) ||
      (ts.isImportSpecifier(parent) && parent.isTypeOnly) || (ts.isExportDeclaration(parent) && parent.isTypeOnly));
}

/** Whatever this file calls it, it has to name the meter once to use it. */
function usesTheMeter(source: ts.SourceFile) {
  let found = false;
  const visit = (node: ts.Node) => {
    found ||= namesTheMeter(node);
    if (!found) ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** The metered calls written in this file, under any name it imports the meter by. */
function meteredCalls(source: ts.SourceFile) {
  const names = new Set(METERED);
  const calls: ts.CallExpression[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isImportSpecifier(node) && node.propertyName && METERED.has(node.propertyName.text)) names.add(node.name.text);
    if (ts.isCallExpression(node)) {
      const called = ts.isPropertyAccessExpression(node.expression) ? node.expression.name : node.expression;
      if (ts.isIdentifier(called) && names.has(called.text)) calls.push(node);
    }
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
      entry = { metered: file !== path.join(root, METER) && usesTheMeter(source), imports: importsOf(root, file, source) };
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

  // Everything else can take long, with or without an AI: a new page or route
  // has the limit, or is added here by someone who knows that it is quick.
  it("is missing only where the work is always quick", async () => {
    const without = (await entries(ROOT)).filter(({ limit }) => limit !== LIMIT).map(({ name }) => name).sort();
    expect(without).toEqual(QUICK);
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

    it("is missed by a job that is started under another name", async () => {
      const route = (from: string) => `import { job } from "@/src/${from}";\nexport async function POST() { await job(); }\n`;
      expect(await app({
        "src/meter.ts": "export async function runMetered(input: object, work: () => Promise<number>) { return work(); }\n",
        "src/renamed.ts": `import { runMetered as go } from "@/src/meter";\nexport async function job() { await go({}, async () => 1); }\n`,
        "src/whole.ts": `import * as meter from "@/src/meter";\nexport async function job() { await meter.runMetered({}, async () => 1); }\n`,
        "src/passed-on.ts": `export { runMetered as job } from "@/src/meter";\n`,
        "src/types.ts": `import type { runMetered as go } from "@/src/meter";\nexport type Go = typeof go;\nexport const job = async () => 1;\n`,
        "app/api/renamed/route.ts": route("renamed"), "app/api/whole/route.ts": route("whole"),
        "app/api/passed-on/route.ts": route("passed-on"), "app/api/types/route.ts": route("types"),
      })).toEqual(["app/api/passed-on/route.ts", "app/api/renamed/route.ts", "app/api/whole/route.ts"]);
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

/** Whether each metered call in this file counts from a start taken earlier. */
function countsFromTheStart(file: string, text: string) {
  return meteredCalls(ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)).map((call) => {
    const argument = call.arguments[0]!;
    // An input built just before is as good as one written in the call.
    const written = ts.isIdentifier(argument)
      ? text.match(new RegExp(`const ${argument.text} = \\{[\\s\\S]*?\\n +\\};`))?.[0] ?? ""
      : argument.getText();
    return /\bstartedAt\b/.test(written) && !/\bDate\b/.test(written);
  });
}

it.each([
  ["written before", "await runMetered({ startedAt }, work);", [true]],
  ["passed on", "await runMetered({ startedAt: input.startedAt }, work);", [true]],
  ["left out", "await runMetered({}, work);", [false]],
  ["taken in the call", "await runMetered({ startedAt: Date.now() }, work);", [false]],
  ["taken in the call, as a date", "await beginMeteredTurn({ startedAt: new Date().getTime() });", [false]],
  ["taken in a helper's call", "await runMetered(meter(startedAt ?? Date.now()), work);", [false]],
  ["left out under another name", `import { runMetered as go } from "./meter";\nawait go({}, work);`, [false]],
])("sees a start that is %s", (_name, text, expected) => {
  expect(countsFromTheStart("made-up.tsx", text)).toEqual(expected);
});

it("every job counts its time from the start of the student's request", () => {
  const files = [path.join(ROOT, "src"), path.join(ROOT, "app")].flatMap(walk).filter((file) => /\.tsx?$/.test(file) && file !== path.join(ROOT, METER));
  const texts = files.map((file) => ({ file: path.relative(ROOT, file), text: readFileSync(file, "utf8").replaceAll("\r\n", "\n") }));
  const calls = texts.flatMap(({ file, text }) =>
    [...METERED].some((name) => text.includes(name)) ? countsFromTheStart(file, text).map((counts) => ({ file, counts })) : []);
  expect(calls.length).toBeGreaterThan(15);
  expect(calls.filter(({ counts }) => !counts)).toEqual([]);
  // Nor may a caller of a helper that takes the start make one up on the spot.
  expect(texts.filter(({ text }) => /\bstartedAt: *(Date\.now|new Date)/.test(text)).map(({ file }) => file)).toEqual([]);

  // And that start is the first thing an action or a route does, before sign-in.
  const starts = texts.flatMap(({ file, text }) =>
    [...text.matchAll(/const (?:startedAt|requestedAt) = Date\.now\(\);\n(.*)/g)].map((match) => ({ file, next: match[1]! })));
  expect(starts.length).toBeGreaterThan(15);
  for (const { next } of starts) expect(next).toMatch(/await require(OnboardedAppUser|ApiUser)\(/);
});
