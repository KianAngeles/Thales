/**
 * Read-only report of flagged research chat replies, newest first, with
 * counts by reason and by model. Prints a short hash of each user id, never
 * an email or id. Only reads; nothing is written.
 *
 *   npm run flags:report
 *   npm run flags:report -- --days 7
 */
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { describeFailure, formatFlagsReport, parseDays } from "../src/features/research/domain/flags-report.mjs";
import { databaseConnection } from "../src/lib/db/connection.mjs";

const parsed = parseDays(process.argv.slice(2));
if (parsed.error) {
  console.error(parsed.error);
  process.exit(1);
}

const prisma = new PrismaClient({
  adapter: new PrismaPg(databaseConnection(process.env.DATABASE_URL)),
});

async function main() {
  const since = new Date(Date.now() - parsed.days * 24 * 60 * 60 * 1000);
  const flags = await prisma.chatReplyFlag.findMany({
    where: { createdAt: { gte: since } },
    orderBy: { createdAt: "desc" },
    select: {
      id: true, userId: true, reason: true, note: true, question: true, replyText: true,
      sourceIds: true, provider: true, model: true, createdAt: true,
    },
  });
  const ids = [...new Set(flags.flatMap((flag) => flag.sourceIds))];
  // Titles are matched per flag on the flag's own user (see the formatter).
  const sources = ids.length
    ? await prisma.researchSource.findMany({
        where: { id: { in: ids }, userId: { in: [...new Set(flags.map((flag) => flag.userId))] } },
        select: { id: true, userId: true, title: true },
      })
    : [];
  console.log(formatFlagsReport({ flags, sources, days: parsed.days }));
}

main()
  .catch((error) => {
    console.error(describeFailure(error));
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
