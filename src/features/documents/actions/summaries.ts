"use server";

import {
  DocumentIngestionStatus,
  ProgressEventType,
  UsageFeature,
} from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/src/lib/db/client";
import { recordProgressEvent } from "@/src/server/progress";
import { requireOnboardedAppUser } from "@/src/server/auth/session";
import { createServerSupabaseClient } from "@/src/lib/supabase/server";
import { generateSummaryWithFallback } from "@/src/lib/ai/pipelines/document-generation";
import { readPreferences } from "@/src/features/settings/server/read";
import { isAnyChatProviderConfigured } from "@/src/features/study-partner/server/chain";
import {
  buildDocumentGroundingContext,
  documentGroundingSelect,
} from "@/src/features/documents/server/grounding";
import { estimateGeneration } from "@/src/features/usage/domain/estimates";
import { isUsageLimitError, runMetered } from "@/src/features/usage/server/meter";

export type SummaryFormState = {
  message?: string;
};

function revalidateSummaryRoutes(documentId: string) {
  revalidatePath("/dashboard");
  revalidatePath("/documents");
  revalidatePath(`/documents/${documentId}`);
}

function getErrorMessage(error: unknown) {
  if (isUsageLimitError(error)) {
    return error.message;
  }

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
    // Gated here rather than deeper down so the refusal is the same
    // { message } the form already renders, and so nothing is generated
    // before the allowance is checked.
    const { value: generated } = await runMetered(
      {
        userId: appUser.id,
        timeZone: appUser.timeZone,
        feature: UsageFeature.SUMMARY,
        estimate: estimateGeneration({ documents: [source], structured: false }),
      },
      async () =>
        generateSummaryWithFallback(
          source,
          (await readPreferences(appUser.id)).preferredProvider,
        ),
    );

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
          // The text this pointed at has just been replaced wholesale, so the
          // record of a hand-edit no longer refers to anything.
          editedAt: null,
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

// --- Hand-editing a saved summary ----------------------------------------
//
// A summary is the one saved output a student reads straight through, so a
// wrong sentence in it is read every time. Regenerating rewrites the whole
// thing and costs a provider request; this rewrites the part that is wrong.

const MAX_SUMMARY_LENGTH = 40000;

export type SummaryEditFormState = {
  message?: string;
  /** Set only on a completed write, so the form knows to close itself.
   *  A bare `{}` cannot say that: it is also the initial state. */
  saved?: boolean;
  fieldErrors?: {
    content?: string;
  };
};

export async function updateSummaryAction(
  _prevState: SummaryEditFormState,
  formData: FormData,
): Promise<SummaryEditFormState> {
  const appUser = await requireOnboardedAppUser();
  const documentId = String(formData.get("documentId") ?? "").trim();

  if (!documentId) {
    return { message: "Document reference is missing." };
  }

  const content = String(formData.get("content") ?? "").trim();

  if (!content) {
    return {
      fieldErrors: {
        content: "A summary cannot be empty. Delete the document instead if that is the intent.",
      },
    };
  }

  if (content.length > MAX_SUMMARY_LENGTH) {
    return {
      fieldErrors: {
        content: `Keep the summary under ${MAX_SUMMARY_LENGTH} characters.`,
      },
    };
  }

  // Scoped by owner rather than by document id alone: a Server Action is
  // reachable by direct POST, not only through the form that renders it.
  const summary = await prisma.summary.findFirst({
    where: {
      documentId,
      userId: appUser.id,
    },
    select: {
      id: true,
    },
  });

  if (!summary) {
    return { message: "Summary not found." };
  }

  // `generationCount` is deliberately left alone — it counts model runs, and
  // this was not one.
  await prisma.summary.update({
    where: {
      id: summary.id,
    },
    data: {
      content,
      editedAt: new Date(),
    },
  });

  revalidateSummaryRoutes(documentId);

  return { saved: true };
}
