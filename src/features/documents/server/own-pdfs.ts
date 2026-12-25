import "server-only";

import { prisma } from "@/src/lib/db/client";

/**
 * Every PDF a student has stored, papers in Research included, for the step
 * before using Thales. The caller must know who is signed in and allowed in.
 */
export function listOwnPdfs(userId: string) {
  return prisma.document.findMany({
    where: { userId, storageBucket: { not: null }, storagePath: { not: null } },
    orderBy: [{ title: "asc" }, { id: "asc" }],
    select: { id: true, title: true },
  });
}
