"use server";

import { DocumentIngestionStatus, ProgressEventType } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/app/_lib/prisma";
import { recordProgressEvent } from "@/app/_lib/progress";
import { requireOnboardedAppUser } from "@/app/_lib/auth/session";
import { createServerSupabaseClient } from "@/app/_lib/supabase/server";
import { generateSummaryWithFallback } from "@/app/_lib/ai/document-generation";
import { isAnyChatProviderConfigured } from "@/app/_lib/ai/study-partner-chain";
import {
  buildDocumentGroundingContext,
  documentGroundingSelect,
} from "@/app/_lib/document-grounding";

export type SummaryFormState = {
  message?: string;
};

function revalidateSummaryRoutes(documentId: string) {
  revalidatePath("/dashboard");
  revalidatePath("/documents");
  revalidatePath(`/documents/${documentId}`);
}

function getErrorMessage(error: unknown) {
  if (error instanceof Error && error.message) {
    return error.message;
  }

  return "Summary generation failed. Try again in a moment.";
}

export async function generateSummaryAction(
  _prevState: SummaryFormState,
  formData: FormData,
): Promise<SummaryFormState> {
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
        "No AI provider is configured yet. Add GEMINI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY before generating summaries.",
    };
  }

  const document = await prisma.document.findFirst({
    where: {
      id: documentId,
      userId: appUser.id,
    },
    select: {
      ...documentGroundingSelect,
      ingestionStatus: true,
    },
  });

  if (!document) {
    return {
      message: "Document not found.",
    };
  }

  if (!document.content.trim() && !document.storagePath) {
    return {
      message: "Add source content or upload a PDF before generating a summary.",
    };
  }

  const hadSummary = Boolean(document.summary);

  try {
    const source = await buildDocumentGroundingContext(
      document,
      await createServerSupabaseClient(),
    );
    const generated = await generateSummaryWithFallback(source);

    await prisma.$transaction(async (tx) => {
      await tx.summary.upsert({
        where: {
          documentId: document.id,
        },
        create: {
          documentId: document.id,
          userId: appUser.id,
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
          generationCount: {
            increment: 1,
          },
        },
      });

      await tx.document.update({
        where: {
          id: document.id,
        },
        data: {
          ingestionStatus: source.file
            ? DocumentIngestionStatus.READY
            : document.ingestionStatus,
        },
      });

      await recordProgressEvent(tx, {
        type: ProgressEventType.SUMMARY_SAVED,
        userId: appUser.id,
        documentId: document.id,
        metadata: {
          regenerated: hadSummary,
        },
      });
    });
  } catch (error) {
    return {
      message: getErrorMessage(error),
    };
  }

  revalidateSummaryRoutes(document.id);
  redirect(
    `/documents/${document.id}?notice=${document.summary ? "summary-regenerated" : "summary-generated"}`,
  );
}
