import "server-only";

import {
  AiProvider,
  DocumentIngestionStatus,
  Prisma,
  ProgressEventType,
} from "@prisma/client";
import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { generateQuizWithFallback } from "@/src/lib/ai/pipelines/document-generation";
import { readPreferences } from "@/src/features/settings/server/read";
import type { AiDocumentContext } from "@/src/lib/ai/grounding/fallback";
import type { QuizIntent } from "@/src/features/study-partner/domain/quiz-intent";
import {
  buildDocumentGroundingContext,
  documentGroundingSelect,
} from "@/src/features/documents/server/grounding";
import { limitStudySetCount } from "@/src/features/documents/domain/study-set-size";
import { studySourceSize } from "@/src/features/usage/domain/estimates";
import { prisma } from "@/src/lib/db/client";
import { PublicError } from "@/src/lib/errors";
import { recordProgressEvent } from "@/src/server/progress";

// Writing a document's quiz, extracted from generateQuizAction so that
// Chat with Thales creates quizzes through the same generation chain, the
// same one-quiz-per-document rule, and the same progress event as the
// document page's button — rather than growing a second quiz system that
// would drift from it.

export const quizGenerationDocumentSelect = {
  ...documentGroundingSelect,
  ingestionStatus: true,
  // Only to price a quiz before the file is downloaded.
  fileSizeBytes: true,
  quizSet: {
    select: {
      id: true,
    },
  },
} as const;

export type QuizGenerationDocument = Prisma.DocumentGetPayload<{
  select: typeof quizGenerationDocumentSelect;
}>;

export type SavedDocumentQuiz = {
  quizSetId: string;
  title: string;
  questionCount: number;
  /** The document already had a quiz, and these questions replaced it. */
  regenerated: boolean;
  provider: AiProvider;
  model: string;
  degradedGrounding: boolean;
};

// documentId is optional because a collection quiz has no document page to
// revalidate — passing null must not produce a "/documents/null" path.
export function revalidateQuizRoutes(documentId: string | null) {
  revalidatePath("/home");
  revalidatePath("/library");

  if (documentId) {
    revalidatePath(`/documents/${documentId}`);
  }

  revalidatePath("/quizzes");
  revalidatePath("/study");
  // Submitting an attempt is what changes a weak spot, and regenerating a
  // quiz empties it — both would otherwise leave this page stale.
  revalidatePath("/quizzes/weak-spots");
}

/** Why a document cannot be quizzed, or null when it can. */
export function getQuizSourceBlocker(document: {
  content: string;
  storagePath: string | null;
}) {
  if (!document.content.trim() && !document.storagePath) {
    return "Add source content or upload a PDF before generating a quiz.";
  }

  return null;
}

/**
 * Generates a quiz from one document and saves it, replacing the document's
 * existing quiz if it has one — the one-quiz-per-document rule the schema
 * enforces, so a repeat request rewrites rather than piling up duplicates.
 *
 * Throws if generation or persistence fails; nothing partial is left behind,
 * because the write is a single transaction.
 */
export async function generateAndSaveDocumentQuiz(input: {
  userId: string;
  /** Already looked up scoped to `userId` — never trusted from a client. */
  document: Omit<QuizGenerationDocument, "fileSizeBytes">;
  supabase: SupabaseClient;
  /** How many questions are wanted. Limited here to what the source supports. */
  count: number;
  /** What a chat message asked for. `count` decides the number, not this. */
  preferences?: QuizIntent | undefined;
  /**
   * Grounding the caller already built for this document. Chat has one in
   * hand by the time a quiz is asked for, and rebuilding it would download
   * and base64 the same PDF a second time.
   */
  source?: AiDocumentContext | undefined;
  /**
   * Runs first in the transaction that saves the quiz. If this throws, the old
   * quiz and its scores stay.
   */
  beforeSave?: ((tx: Prisma.TransactionClient) => Promise<void>) | undefined;
  /**
   * More to save with the quiz, in the same transaction and after it. If this
   * throws, the quiz isn't saved and the one it would have replaced stays.
   */
  onSave?: ((tx: Prisma.TransactionClient, saved: SavedDocumentQuiz) => Promise<void>) | undefined;
}): Promise<SavedDocumentQuiz> {
  const { document, userId } = input;
  const regenerated = Boolean(document.quizSet);
  const title = `${document.title} quiz`;

  const source =
    input.source ?? (await buildDocumentGroundingContext(document, input.supabase));
  const generated = await generateQuizWithFallback(
    source,
    {
      ...input.preferences,
      questionCount: limitStudySetCount(
        input.count,
        studySourceSize([source]).readableWords,
      ),
    },
    (await readPreferences(userId)).preferredProvider,
  );

  const quizFields = {
    title,
    model: generated.model,
    provider: generated.provider,
    degradedGrounding: generated.degradedGrounding,
    questions: {
      create: generated.value.map((question, index) => ({
        prompt: question.prompt,
        choices: question.choices,
        correctChoice: question.correctChoice,
        explanation: question.explanation,
        position: index,
      })),
    },
  };

  try {
    return await prisma.$transaction(async (tx) => {
      await input.beforeSave?.(tx);

      const existingSet = await tx.quizSet.findUnique({
        where: {
          documentId: document.id,
        },
        select: {
          id: true,
        },
      });

      let setId: string;

      if (existingSet) {
        // An attempt's answers are keyed by question id, so replacing the
        // questions makes the old scores meaningless.
        await tx.quizAttempt.deleteMany({
          where: {
            quizSetId: existingSet.id,
          },
        });

        await tx.quizQuestion.deleteMany({
          where: {
            quizSetId: existingSet.id,
          },
        });

        await tx.quizSet.update({
          where: {
            id: existingSet.id,
          },
          data: {
            ...quizFields,
            generationCount: {
              increment: 1,
            },
          },
        });

        setId = existingSet.id;
      } else {
        const created = await tx.quizSet.create({
          data: {
            documentId: document.id,
            userId,
            ...quizFields,
          },
          select: {
            id: true,
          },
        });

        setId = created.id;
      }

      if (source.file && document.ingestionStatus !== DocumentIngestionStatus.READY) {
        await tx.document.update({
          where: {
            id: document.id,
          },
          data: {
            ingestionStatus: DocumentIngestionStatus.READY,
          },
        });
      }

      await recordProgressEvent(tx, {
        type: ProgressEventType.QUIZ_SAVED,
        userId,
        documentId: document.id,
        metadata: {
          regenerated,
        },
      });

      const saved = {
        quizSetId: setId,
        title,
        questionCount: generated.value.length,
        regenerated,
        provider: generated.provider,
        model: generated.model,
        degradedGrounding: generated.degradedGrounding,
      };

      await input.onSave?.(tx, saved);

      return saved;
    });
  } catch (error) {
    // findUnique-then-create is not atomic under READ COMMITTED, so two
    // requests for the same document can race to the unique index on
    // documentId — easy to trigger now that chat is a second way in.
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      throw new PublicError(
        "A quiz for this document is already being generated.",
        "CONFLICT",
      );
    }

    throw error;
  }
}
