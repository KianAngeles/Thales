/**
 * How far each feature's credit hold is from what the run actually cost.
 *
 * Issue #101, step 1: instrument before changing a formula. Every metered call
 * already writes both numbers to UsageEntry — `estimatedCredits` is the hold,
 * `actualCredits` what the providers reported — so this reads them rather
 * than adding anything new. Read-only; it writes nothing.
 *
 *   node scripts/estimate-accuracy.mjs            # last 30 days
 *   node scripts/estimate-accuracy.mjs --days 7
 *
 * `ratio` is actual / estimated. Above 1 the hold was too small: the run
 * started on a balance it then overspent. `under` is how many runs that was.
 */
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { databaseConnection } from "../src/lib/db/connection.mjs";

const daysFlag = process.argv.indexOf("--days");
const days = daysFlag === -1 ? 30 : Number(process.argv[daysFlag + 1]);

if (!Number.isFinite(days) || days <= 0) {
  console.error("--days needs a positive number.");
  process.exit(1);
}

const prisma = new PrismaClient({
  adapter: new PrismaPg(databaseConnection(process.env.DATABASE_URL)),
});

async function main() {
  // Settled only: a released hold generated nothing, and an expired one never
  // reported. Rows with a zero estimate cannot give a ratio and are skipped, and
  // so are rows at zero credits: a waived turn says nothing about its estimate.
  const rows = await prisma.$queryRaw`
    SELECT
      "feature"::text AS feature,
      COUNT(*)::int AS runs,
      ROUND(AVG("estimatedCredits"))::int AS mean_estimate,
      ROUND(AVG("actualCredits"))::int AS mean_actual,
      ROUND(percentile_cont(0.5) WITHIN GROUP (
        ORDER BY "actualCredits"::float / "estimatedCredits"
      )::numeric, 2)::float AS median_ratio,
      ROUND(percentile_cont(0.9) WITHIN GROUP (
        ORDER BY "actualCredits"::float / "estimatedCredits"
      )::numeric, 2)::float AS p90_ratio,
      ROUND(MAX("actualCredits"::float / "estimatedCredits")::numeric, 2)::float AS worst_ratio,
      COUNT(*) FILTER (WHERE "actualCredits" > "estimatedCredits")::int AS under
    FROM "UsageEntry"
    WHERE "status" = 'SETTLED'
      AND "estimatedCredits" > 0
      AND "actualCredits" > 0
      AND "createdAt" >= NOW() - make_interval(days => ${days})
    GROUP BY "feature"
    ORDER BY median_ratio DESC
  `;

  if (rows.length === 0) {
    console.log(`No settled usage in the last ${days} days.`);
    return;
  }

  console.log(`Settled runs, last ${days} days. ratio = actual / estimated.\n`);
  console.table(rows);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
