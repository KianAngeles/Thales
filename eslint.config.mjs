import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Vendored third-party artifacts, not project source. `pdf.worker.min.mjs`
    // is a minified pdf.js build shipped for react-pdf; linting it produced
    // 1,477 of the 1,628 problems `npm run lint` reported — including every
    // error — which is why the script had been failing on main and everyone had
    // fallen back to linting `app/` by hand.
    "public/**",
    ".claude/**",
    // Checked-in agent skills are vendored tool runtime, not product source.
    // Their upstream lint rules and generated scripts are owned separately.
    ".agents/**",
  ]),
]);

export default eslintConfig;
