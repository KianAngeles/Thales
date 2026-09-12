"use server";

import {
  DocumentOrigin,
  Prisma,
  ProgressEventType,
  UsageFeature,
} from "@prisma/client";
import { redirect } from "next/navigation";
import { prisma } from "@/src/lib/db/client";
import { recordProgressEvent } from "@/src/server/progress";
import { requireOnboardedAppUser } from "@/src/server/auth/session";
import { createServerSupabaseClient } from "@/src/lib/supabase/server";
import {
  generateQuizWithFallback,
} from "@/src/lib/ai/pipelines/document-generation";
import { readPreferences } from "@/src/features/settings/server/read";
import {
  generateAndSaveDocumentQuiz,
  getQuizSourceBlocker,
  quizGenerationDocumentSelect,
  revalidateQuizRoutes,
} from "@/src/features/quizzes/server/generation";
import {
  buildCollectionGroundingContext,
  collectionSourceSelect,
} from "@/src/features/documents/server/collection-grounding";
import {
  MAX_COLLECTION_DOCUMENTS,
  MIN_COLLECTION_DOCUMENTS,
} from "@/src/features/documents/domain/study-limits";
import { isAnyChatProviderConfigured } from "@/src/features/study-partner/server/chain";
import { buildDocumentGroundingContext } from "@/src/features/documents/server/grounding";
import { estimateGeneration } from "@/src/features/usage/domain/estimates";
import { runMetered } from "@/src/features/usage/server/meter";
import { getErrorMessage } from "@/src/lib/errors";

// Turning a document or a collection into a saved quiz.
//
// Split out of a 1,056-line quizzes.ts that also held attempt scoring, question
// editing, and a flashcard action that never belonged to quizzes at all. These
// two share the generation pipeline, the metering wrapper, and the grounding
// context; nothing else in the old file did.

export type QuizGenerationFormState = {
  message?: string;
};

export async function generateQuizAction(
  _prevState: QuizGenerationFormState,
  formData: FormData,
): Promise<QuizGenerationFormState> {
  const appUser = await requireOnboardedAppUser();
  const documentId = String(formData.get("documentId") ?? "").trim();

  if (!documentId) {
    return {
      message: "Document reference is missing.",
    };
  }

  if (!isAnyChatProviderConfigured()) {
    return {
      message:
        "No AI provider is configured yet. Add GEMINI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY before generating quizzes.",
    };
  }

  const document = await prisma.document.findFirst({
    where: {
      id: documentId,
      userId: appUser.id,
    },
    select: quizGenerationDocumentSelect,
  });

  if (!document) {
    return {
      message: "Document not found.",
    };
  }

  const blocker = getQuizSourceBlocker(document);

  if (blocker) {
    return {
      message: blocker,
    };
  }

  const hadQuiz = Boolean(document.quizSet);

  try {
    const supabase = await createServerSupabaseClient();
    const source = await buildDocumentGroundingContext(document, supabase);

    await runMetered(
      {
        userId: appUser.id,
        timeZone: appUser.timeZone,
        feature: UsageFeature.QUIZ,
        estimate: estimateGeneration({ documents: [source], structured: true }),
      },
      () =>
        generateAndSaveDocumentQuiz({
          userId: appUser.id,
          document,
          supabase,
          source,
        }),
    );
  } catch (error) {
    return {
      message: getErrorMessage(
        error,
        "Quiz generation failed. Try again in a moment.",
        "document quiz generation",
      ),
    };
  }

  revalidateQuizRoutes(document.id);
  redirect(
    `/documents/${document.id}?view=quiz&notice=${hadQuiz ? "quiz-regenerated" : "quiz-generated"}`,
  );
}

/**
 * One quiz spanning every document in a collection. Deliberately the same
 * generation chain, grading, attempt history and score trends as a
 * per-document quiz — only the grounding differs, so nothing downstream has
 * to know where the questions came from.
 */
export async function generateCollectionQuizAction(
  _prevState: QuizGenerationFormState,
  formData: FormData,
): Promise<QuizGenerationFormState> {
  const appUser = await requireOnboardedAppUser();
  const collectionId = String(formData.get("collectionId") ?? "").trim();

  if (!collectionId) {
    return {
      message: "Collection reference is missing.",
    };
  }

  if (!isAnyChatProviderConfigured()) {
    return {
      message:
        "No AI provider is configured yet. Add GEMINI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY before generating a quiz.",
    };
  }

  const collection = await prisma.collection.findFirst({
    where: {
      id: collectionId,
      userId: appUser.id,
    },
    select: {
      id: true,
      name: true,
      quizSet: {
        select: {
          id: true,
        },
      },
      documents: {
        // Chat attachments live in the library's document table but are not
        // part of it, so they must not silently pad a collection quiz.
        where: {
          origin: DocumentOrigin.LIBRARY,
        },
        orderBy: {
          updatedAt: "desc",
        },
        take: MAX_COLLECTION_DOCUMENTS,
        select: collectionSourceSelect,
      },
    },
  });

  if (!collection) {
    return {
      message: "Collection not found.",
    };
  }

  if (collection.documents.length < MIN_COLLECTION_DOCUMENTS) {
    return {
      message: `A collection quiz needs at least ${MIN_COLLECTION_DOCUMENTS} documents. Add another document to "${collection.name}" first.`,
    };
  }

  const hadQuiz = Boolean(collection.quizSet);
  let quizSetId: string;

  try {
    const grounding = await buildCollectionGroundingContext(
      collection,
      collection.documents,
      await createServerSupabaseClient(),
    );

    // Refusing beats quietly generating a "collection" quiz that only saw
    // half the collection.
    if (grounding.used.length < MIN_COLLECTION_DOCUMENTS) {
      const unreadable = grounding.skipped
        .map((document) => `"${document.title}"`)
        .join(", ");

      return {
        message: unreadable
          ? `No readable text could be pulled from ${unreadable}, which leaves too little to build a collection quiz from. Scanned PDFs need a text-based version.`
          : "There is not enough readable material in this collection to build a quiz yet.",
      };
    }

    // A collection quiz reads every document in the collection, which
    // makes it the most expensive single action in the app.
    const { value: generated } = await runMetered(
      {
        userId: appUser.id,
        timeZone: appUser.timeZone,
        feature: UsageFeature.COLLECTION_QUIZ,
        estimate: estimateGeneration({
          documents: [grounding.source],
          structured: true,
        }),
      },
      async () =>
        generateQuizWithFallback(
          grounding.source,
          undefined,
          (await readPreferences(appUser.id)).preferredProvider,
        ),
    );

    quizSetId = await prisma.$transaction(async (tx) => {
      const existingSet = await tx.quizSet.findUnique({
        where: {
          collectionId: collection.id,
        },
        select: {
          id: true,
        },
      });

      const quizFields = {
        title: `${collection.name} collection quiz`,
        model: generated.model,
        provider: generated.provider,
        degradedGrounding: generated.degradedGrounding,
        sourceDocumentIds: grounding.used.map((document) => document.id),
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

      let setId: string;

      if (existingSet) {
        // An attempt's answers are keyed by question id, so replacing the
        // questions makes the old scores meaningless. Same trade the
        // per-document path already makes on regenerate.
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
            collectionId: collection.id,
            userId: appUser.id,
            ...quizFields,
          },
          select: {
            id: true,
          },
        });

        setId = created.id;
      }

      await recordProgressEvent(tx, {
        type: ProgressEventType.QUIZ_SAVED,
        userId: appUser.id,
        documentId: null,
        metadata: {
          regenerated: hadQuiz,
          collectionName: collection.name,
        },
      });

      return setId;
    });
  } catch (error) {
    // findUnique-then-create is not atomic under READ COMMITTED, so a
    // double-click can race to the unique index on collectionId.
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return {
        message: "A quiz for this collection is already being generated.",
      };
    }

    return {
      message: getErrorMessage(
        error,
        "Quiz generation failed. Try again in a moment.",
        "collection quiz generation",
      ),
    };
  }

  revalidateQuizRoutes(null);
  redirect(
    `/quizzes?set=${quizSetId}&notice=${hadQuiz ? "collection-quiz-regenerated" : "collection-quiz-generated"}`,
  );
}
