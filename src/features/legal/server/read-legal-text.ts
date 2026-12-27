import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";

/** The approved words. next.config.ts puts both files in the deployed app. */
export function readLegalText(name: "privacy" | "terms") {
  return readFile(path.join(process.cwd(), "docs", "legal", `${name}.md`), "utf8");
}
