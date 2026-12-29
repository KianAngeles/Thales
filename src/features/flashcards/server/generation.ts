import "server-only";

import {
  AiProvider,
  DocumentIngestionStatus,
  Prisma,
  ProgressEventType,
} from "@prisma/client";
import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { generateFlashcardsWithFallback } from "@/src/lib/ai/pipelines/document-generation";
import { readPreferences } from "@/src/features/settings/server/read";
import type { AiDocumentContext } from "@/src/lib/ai/grounding/fallback";
import {
  buildDocumentGroundingContext,
  documentGroundingSelect,
} from "@/src/features/documents/server/grounding";
import { limitStudySetCount } from "@/src/features/documents/domain/study-set-size";
import { studySourceSize } from "@/src/features/usage/domain/estimates";
import { revalidateDocumentRoutes } from "@/src/features/documents/actions/revalidate";
import { prisma } from "@/src/lib/db/client";
import { recordProgressEvent } from "@/src/server/progress";

// Writing a document's flashcard deck, extracted from generateFlashcardsAction
// to sit alongside quizzes/server/generation.ts and
// documents/server/summary-generation.ts. "Regenerate everything" calls all
// three one after another, which an action ending in redirect() cannot support.

export const flashcardGenerationDocumentSelect = {
  ...documentGroundingSelect,
  ingestionStatus: true,
  flashcardSet: {
    select: {
      id: true,
    },
  },
} as const;

export type FlashcardGenerationDocument = Prisma.DocumentGetPayload<{
  select: typeof flashcardGenerationDocumentSelect;
}>;

export type SavedDocumentFlashcards = {
  cardCount: number;
  /** The document already had a deck, and these cards replaced it. */
  regenerated: boolean;
  provider: AiProvider;
  model: string;
  degradedGrounding: boolean;
};

/** Why a document cannot be turned into cards, or null when it can. */
export function getFlashcardSourceBlocker(document: {
  content: string;
  storagePath: string | null;
}) {
  if (!document.content.trim() && !document.storagePath) {
    return "Add source content or upload a PDF before generating flashcards.";
  }

  return null;
}

export async function generateAndSaveDocumentFlashcards(input: {
  userId: string;
  /** Already looked up scoped to `userId` — never trusted from a client. */
  document: FlashcardGenerationDocument;
  supabase: SupabaseClient;
  /** How many cards are wanted. Limited here to what the source supports. */
  count: number;
  /** Grounding the caller already built, so a PDF is fetched once per request. */
  source?: AiDocumentContext | undefined;
}): Promise<SavedDocumentFlashcards> {
  const { document, userId } = input;
  const regenerated = Boolean(document.flashcardSet);
  const title = `${document.title} flashcards`;

  const source =
    input.source ?? (await buildDocumentGroundingContext(document, input.supabase));
  const generated = await generateFlashcardsWithFallback(
    source,
    limitStudySetCount(input.count, studySourceSize([source]).readableWords),
    (await readPreferences(userId)).preferredProvider,
  );

  const cards = {
    create: generated.value.map((card, index) => ({
      prompt: card.prompt,
      answer: card.answer,
      position: index,
    })),
  };

  await prisma.$transaction(async (tx) => {
    const existingSet = await tx.flashcardSet.findUnique({
      where: {
        documentId: document.id,
      },
      select: {
        id: true,
      },
    });

    if (existingSet) {
      await tx.flashcard.deleteMany({
        where: {
          flashcardSetId: existingSet.id,
        },
      });

      await tx.flashcardSet.update({
        where: {
          id: existingSet.id,
        },
        data: {
          title,
          model: generated.model,
          provider: generated.provider,
          degradedGrounding: generated.degradedGrounding,
          generationCount: {
            increment: 1,
          },
          cards,
        },
      });
    } else {
      await tx.flashcardSet.create({
        data: {
          documentId: document.id,
          userId,
          title,
          model: generated.model,
          provider: generated.provider,
          degradedGrounding: generated.degradedGrounding,
          cards,
        },
      });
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
      type: ProgressEventType.FLASHCARDS_SAVED,
      userId,
      documentId: document.id,
      metadata: {
        regenerated,
      },
    });
  });

  return {
    cardCount: generated.value.length,
    regenerated,
    provider: generated.provider,
    model: generated.model,
    degradedGrounding: generated.degradedGrounding,
  };
}

/**
 * Refresh what a change to a deck's cards affects.
 *
 * `documentId` is nullable because a hand-written deck has none. Passed
 * straight through: `revalidateDocumentRoutes` already takes an optional id and
 * refreshes the library and dashboard either way, so only the per-document page
 * is skipped — which is right, since there is no such page to refresh.
 */
export function revalidateFlashcardRoutes(documentId: string | null) {
  revalidateDocumentRoutes(documentId ?? undefined);
  revalidatePath("/flashcards");
  revalidatePath("/study");
}
