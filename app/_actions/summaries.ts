"use server";

import { DocumentIngestionStatus, ProgressEventType } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/app/_lib/prisma";
import { recordProgressEvent } from "@/app/_lib/progress";
import { requireOnboardedAppUser } from "@/app/_lib/auth/session";
import { createServerSupabaseClient } from "@/app/_lib/supabase/server";
import { generateGeminiSummary, isGeminiConfigured } from "@/app/_lib/gemini";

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

  if (!isGeminiConfigured()) {
    return {
      message:
        "Gemini is not configured yet. Add GEMINI_API_KEY before generating summaries.",
    };
  }

  const document = await prisma.document.findFirst({
    where: {
      id: documentId,
      userId: appUser.id,
    },
    select: {
      id: true,
      title: true,
      content: true,
      ingestionStatus: true,
      storageBucket: true,
      storagePath: true,
      originalFileName: true,
      fileMimeType: true,
      summary: {
        select: {
          id: true,
        },
      },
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

  let file:
    | {
        name: string;
        mimeType: string;
        dataBase64: string;
      }
    | undefined;

  try {
    if (document.storageBucket && document.storagePath) {
      const supabase = await createServerSupabaseClient();
      const { data, error } = await supabase.storage
        .from(document.storageBucket)
        .download(document.storagePath);

      if (error || !data) {
        return {
          message:
            "The attached PDF could not be loaded for summary generation right now.",
        };
      }

      const bytes = Buffer.from(await data.arrayBuffer()).toString("base64");

      file = {
        name: document.originalFileName || "document.pdf",
        mimeType: document.fileMimeType || "application/pdf",
        dataBase64: bytes,
      };
    }

    const generated = await generateGeminiSummary({
      title: document.title,
      content: document.content,
      file,
    });

    await prisma.$transaction(async (tx) => {
      await tx.summary.upsert({
        where: {
          documentId: document.id,
        },
        create: {
          documentId: document.id,
          content: generated.content,
          model: generated.model,
        },
        update: {
          content: generated.content,
          model: generated.model,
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
          ingestionStatus: file
            ? DocumentIngestionStatus.READY
            : document.ingestionStatus,
        },
      });

      await recordProgressEvent(tx, {
        type: ProgressEventType.SUMMARY_SAVED,
        userId: appUser.id,
        documentId: document.id,
        metadata: {
          regenerated: Boolean(document.summary),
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
