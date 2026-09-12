import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

describe("product ESLint scope", () => {
  it("keeps checked-in agent runtime outside product lint ownership", () => {
    const config = readFileSync(
      join(process.cwd(), "eslint.config.mjs"),
      "utf8",
    );

    expect(config).toContain('".agents/**"');
  });

  it("keeps CI on the same strict lint command developers run", () => {
    const workflow = readFileSync(
      join(process.cwd(), ".github/workflows/ci.yml"),
      "utf8",
    );

    expect(workflow).toContain("run: npm run lint -- --max-warnings=0");
  });
});
