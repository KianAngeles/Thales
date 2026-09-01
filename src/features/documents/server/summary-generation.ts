import "server-only";

import {
  AiProvider,
  DocumentIngestionStatus,
  Prisma,
  ProgressEventType,
} from "@prisma/client";
import type { SupabaseClient } from "@supabase/supabase-js";
import { generateSummaryWithFallback } from "@/src/lib/ai/pipelines/document-generation";
import { readPreferences } from "@/src/features/settings/server/read";
import type { AiDocumentContext } from "@/src/lib/ai/grounding/fallback";
import {
  buildDocumentGroundingContext,
  documentGroundingSelect,
} from "@/src/features/documents/server/grounding";
import { prisma } from "@/src/lib/db/client";
import { recordProgressEvent } from "@/src/server/progress";

// Writing a document's summary, extracted from generateSummaryAction the way
// quizzes/server/generation.ts was extracted from generateQuizAction, and for
// the same reason: "Regenerate everything" needs to run all three generators in
// one request, and an action that ends in redirect() cannot be called in
// sequence.

export const summaryGenerationDocumentSelect = {
  ...documentGroundingSelect,
  ingestionStatus: true,
} as const;

export type SummaryGenerationDocument = Prisma.DocumentGetPayload<{
  select: typeof summaryGenerationDocumentSelect;
}>;

export type SavedDocumentSummary = {
  /** The document already had a summary, and this replaced it. */
  regenerated: boolean;
  provider: AiProvider;
  model: string;
  degradedGrounding: boolean;
};

/** Why a document cannot be summarised, or null when it can. */
export function getSummarySourceBlocker(document: {
  content: string;
  storagePath: string | null;
}) {
  if (!document.content.trim() && !document.storagePath) {
    return "Add source content or upload a PDF before generating a summary.";
  }

  return null;
}

export async function generateAndSaveDocumentSummary(input: {
  userId: string;
  /** Already looked up scoped to `userId` — never trusted from a client. */
  document: SummaryGenerationDocument;
  supabase: SupabaseClient;
  /**
   * Grounding the caller already built. Regenerating all three artifacts
   * rebuilds it once rather than downloading and base64-ing the same PDF
   * three times.
   */
  source?: AiDocumentContext | undefined;
}): Promise<SavedDocumentSummary> {
  const { document, userId } = input;
  const regenerated = Boolean(document.summary);

  const source =
    input.source ?? (await buildDocumentGroundingContext(document, input.supabase));
  const generated = await generateSummaryWithFallback(
    source,
    (await readPreferences(userId)).preferredProvider,
  );

  await prisma.$transaction(async (tx) => {
    await tx.summary.upsert({
      where: {
        documentId: document.id,
      },
      create: {
        documentId: document.id,
        userId,
        content: generated.value,
        model: generated.model,
        provider: generated.provider,
        degradedGrounding: generated.degradedGrounding,
      },
      update: {
        content: generated.value,
        model: generated.model,
        provider: generated.provider,
        degradedGrounding: generated.degradedGrounding,
        // The text this pointed at has just been replaced wholesale, so the
        // record of a hand-edit no longer refers to anything.
        editedAt: null,
        generationCount: {
          increment: 1,
        },
      },
    });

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
      type: ProgressEventType.SUMMARY_SAVED,
      userId,
      documentId: document.id,
      metadata: {
        regenerated,
      },
    });
  });

  return {
    regenerated,
    provider: generated.provider,
    model: generated.model,
    degradedGrounding: generated.degradedGrounding,
  };
}
