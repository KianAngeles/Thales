import "server-only";

import type { Prisma } from "@prisma/client";
import {
  QUIZ_OFFER_QUIZ_CHANGED,
  type ReplacedQuiz,
} from "@/src/features/study-partner/domain/quiz-offer";
import { prisma } from "@/src/lib/db/client";
import { PublicError } from "@/src/lib/errors";

// The saved quiz an offer would replace. A student is warned about it before
// they press, so it is only deleted while it is still the one in the warning.

/** What each document would lose today, by document id. Nothing to lose, no entry. */
export async function readReplacedQuizzes(
  documentIds: string[],
  db: Prisma.TransactionClient = prisma,
): Promise<Map<string, ReplacedQuiz>> {
  const quizzes = documentIds.length > 0
    ? await db.quizSet.findMany({
        where: { documentId: { in: documentIds } },
        select: {
          id: true,
          documentId: true,
          generationCount: true,
          _count: { select: { questions: true, attempts: true } },
        },
      })
    : [];

  return new Map(
    quizzes.flatMap(({ id, documentId, generationCount, _count: { questions, attempts } }) =>
      documentId && questions + attempts > 0
        ? [[
            documentId,
            // A quiz is rewritten in place, so its id alone doesn't tell two apart.
            { questions, attempts, version: [id, generationCount, questions, attempts].join(".") },
          ] as const]
        : [],
    ),
  );
}

/** Whether pressing would delete something the student wasn't warned about. */
export function isUnwarned(today: ReplacedQuiz | undefined, warnedVersion: unknown) {
  return today !== undefined && today.version !== warnedVersion;
}

export class QuizChangedError extends PublicError {
  constructor() {
    super(QUIZ_OFFER_QUIZ_CHANGED, "CONFLICT");
  }
}

/**
 * Checked again as the new quiz is saved, because an AI takes long enough to
 * write one that the student can finish the old quiz meanwhile. The lock makes
 * a score being saved right now wait until after.
 */
export async function assertWarnedAbout(
  tx: Prisma.TransactionClient,
  documentId: string,
  warnedVersion: unknown,
) {
  await tx.$queryRaw`SELECT "id" FROM "QuizSet" WHERE "documentId" = ${documentId} FOR UPDATE`;

  if (isUnwarned((await readReplacedQuizzes([documentId], tx)).get(documentId), warnedVersion)) {
    throw new QuizChangedError();
  }
}
