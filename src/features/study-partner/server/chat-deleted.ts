import "server-only";

import type { Prisma } from "@prisma/client";
import { prisma } from "@/src/lib/db/client";

/**
 * Whether the student's chat is gone, which is why its reply couldn't be saved.
 * Deleting it while the reply was written is their own action, so the turn is
 * charged. If that can't be read, the answer is no, which keeps the turn free.
 */
export async function isChatDeleted(where: Prisma.ChatSessionWhereInput, label: string) {
  try {
    return !(await prisma.chatSession.findFirst({ where, select: { id: true } }));
  } catch (error) {
    console.error(`[${label}] could not check whether the chat still exists:`, error);
    return false;
  }
}
