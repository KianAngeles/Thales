import "server-only";

import { after } from "next/server";
import { isOwnerSignedIn } from "@/src/features/settings/server/invites";
import { prisma } from "@/src/lib/db/client";
import { createLogger } from "@/src/lib/logger";

const log = createLogger("support.reports");

/** The privacy page says 6 months. */
const KEPT_MS = 180 * 24 * 60 * 60_000;
const MAX_LISTED = 50;
const SWEEP_INTERVAL_MS = 60 * 60_000;

// Kept on the process, not the module: Next can load a module more than once.
const shared = globalThis as typeof globalThis & { nextReportSweepAt?: number };

export function saveReport(report: {
  userId: string;
  text: string;
  path: string;
  reference: string | null;
  messageId: string | null;
}) {
  // The time is set here, so the email and the list show the same one.
  return prisma.problemReport.create({ data: { ...report, createdAt: new Date() } });
}

export type OwnerReport = {
  id: string;
  text: string;
  path: string;
  reference: string | null;
  messageId: string | null;
  createdAt: Date;
  email: string;
};

/** The newest first. The cleanup can be late, so old ones are left out here too. For the owner only. */
export async function listReports(): Promise<OwnerReport[]> {
  if (!(await isOwnerSignedIn())) {
    throw new Error("Only the owner can see the problem reports.");
  }

  const reports = await prisma.problemReport.findMany({
    where: { createdAt: { gte: new Date(Date.now() - KEPT_MS) } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: MAX_LISTED,
    select: {
      id: true,
      text: true,
      path: true,
      reference: true,
      messageId: true,
      createdAt: true,
      user: { select: { email: true } },
    },
  });

  return reports.map(({ user, ...report }) => ({ ...report, email: user.email }));
}

/** Whoever calls this has checked that it is the owner. */
export async function deleteReport(id: string) {
  await prisma.problemReport.deleteMany({ where: { id } });
}

/**
 * Deletes old reports after the response, once an hour at most. There is no
 * scheduler in this app, so it follows a page or a report.
 */
export function sweepOldReportsLater() {
  const now = Date.now();
  if (now < (shared.nextReportSweepAt ?? 0)) return;

  try {
    after(sweepOldReports);
    shared.nextReportSweepAt = now + SWEEP_INTERVAL_MS;
  } catch {
    // `after` throws where there is no request, as in a script. The next page sweeps.
  }
}

async function sweepOldReports() {
  try {
    await prisma.problemReport.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - KEPT_MS) } } });
  } catch (error) {
    log.error("could not delete old reports", { error: error instanceof Error ? error.name : "unknown" });
  }
}
