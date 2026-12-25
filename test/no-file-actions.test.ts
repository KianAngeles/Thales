import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { describe, expect, it } from "vitest";
import nextConfig from "@/next.config";

// PDFs go from the browser straight to storage. The host refuses a request over
// 4.5 MB, so a server action or API route that takes a file works on this
// computer and fails once it is live.

const READS_A_FILE: [string, RegExp][] = [
  ["instanceof File", /\binstanceof\s+(?:File|Blob)\b/],
  ["a File type", /(?::|\bas|<|\|)\s*(?:File|Blob)\b/],
  [".arrayBuffer()", /\.\s*arrayBuffer\s*\(/],
  [".blob()", /\.\s*blob\s*\(/],
  [".bytes()", /\.\s*bytes\s*\(/],
  [".stream()", /\.\s*stream\s*\(/],
  [".formData()", /\.\s*formData\s*\(/],
];

/** What in this code takes a file from a request. */
function fileReads(source: string) {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  return READS_A_FILE.filter(([, pattern]) => pattern.test(code)).map(([name]) => name);
}

const isEntryPoint = (path: string, source: string) =>
  /(^|\/)actions\//.test(path) || path.startsWith("app/api/") || /^\s*["']use server["']/m.test(source);

const entryPoints = ["src", "app"]
  .flatMap((root) => readdirSync(root, { recursive: true, encoding: "utf8" }).map((file) => join(root, file)))
  .filter((file) => /\.tsx?$/.test(file))
  .map((file) => ({ path: file.split(sep).join("/"), source: readFileSync(file, "utf8") }))
  .filter(({ path, source }) => isEntryPoint(path, source));

function megabytes(limit: unknown) {
  const [, amount, unit] = /^(\d+(?:\.\d+)?)\s*(kb|mb)$/i.exec(String(limit)) ?? [];
  return unit ? Number(amount) / (unit.toLowerCase() === "kb" ? 1024 : 1) : Number.NaN;
}

describe("no server action or API route takes a file", () => {
  it.each([
    ["if (!(value instanceof File)) return;", "instanceof File"],
    ['const file = form.get("file") as File;', "a File type"],
    ["export async function save(file: File) {}", "a File type"],
    ["const bytes = await file.arrayBuffer();", ".arrayBuffer()"],
    ["const blob = await request.blob();", ".blob()"],
    ["const bytes = await request?.bytes();", ".bytes()"],
    ["for await (const chunk of file\n  .stream()) {}", ".stream()"],
    ["const form = await request.formData();", ".formData()"],
  ])("catches %s", (source, name) => {
    expect(fileReads(source)).toContain(name);
  });

  it("lets ordinary form fields and comments through", () => {
    expect(fileReads('// instanceof File\nconst id = String(formData.get("uploadId") ?? "");')).toEqual([]);
  });

  it("finds none in the app", () => {
    const paths = entryPoints.map(({ path }) => path);
    expect(paths).toContain("src/features/documents/actions/uploads.ts");
    expect(paths.some((path) => path.startsWith("app/api/"))).toBe(true);

    const found = entryPoints.flatMap(({ path, source }) => fileReads(source).map((name) => `${path}: ${name}`));
    expect(found).toEqual([]);
  });

  it("keeps the request limits under what the host allows", () => {
    const { proxyClientMaxBodySize, serverActions } = nextConfig.experimental!;
    expect(megabytes(proxyClientMaxBodySize)).toBeLessThanOrEqual(4);
    expect(megabytes(serverActions!.bodySizeLimit)).toBeLessThanOrEqual(4);
  });
});
