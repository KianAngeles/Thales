"use server";

import { DocumentIngestionStatus, ProgressEventType } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/app/_lib/prisma";
import { recordProgressEvent } from "@/app/_lib/progress";
import { requireOnboardedAppUser } from "@/app/_lib/auth/session";
import { createServerSupabaseClient } from "@/app/_lib/supabase/server";
import { generateGeminiFlashcards, isGeminiConfigured } from "@/app/_lib/gemini";

export type FlashcardFormState = {
  message?: string;
};

function revalidateFlashcardRoutes(documentId: string) {
  revalidatePath("/dashboard");
  revalidatePath("/documents");
  revalidatePath(`/documents/${documentId}`);
  revalidatePath("/flashcards");
}

function getErrorMessage(error: unknown) {
  if (error instanceof Error && error.message) {
    return error.message;
  }

  return "Flashcard generation failed. Try again in a moment.";
}

export async function generateFlashcardsAction(
  _prevState: FlashcardFormState,
  formData: FormData,
): Promise<FlashcardFormState> {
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
        "Gemini is not configured yet. Add GEMINI_API_KEY before generating flashcards.",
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
          content: true,
        },
      },
      flashcardSet: {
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
      message: "Add source content or upload a PDF before generating flashcards.",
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
            "The attached PDF could not be loaded for flashcard generation right now.",
        };
      }

      file = {
        name: document.originalFileName || "document.pdf",
        mimeType: document.fileMimeType || "application/pdf",
        dataBase64: Buffer.from(await data.arrayBuffer()).toString("base64"),
      };
    }

    const generated = await generateGeminiFlashcards({
      title: document.title,
      content: document.content,
      summary: document.summary?.content,
      file,
    });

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
            title: `${document.title} flashcards`,
            model: generated.model,
            generationCount: {
              increment: 1,
            },
            cards: {
              create: generated.cards.map((card, index) => ({
                prompt: card.prompt,
                answer: card.answer,
                position: index,
              })),
            },
          },
        });
      } else {
        await tx.flashcardSet.create({
          data: {
            documentId: document.id,
            title: `${document.title} flashcards`,
            model: generated.model,
            cards: {
              create: generated.cards.map((card, index) => ({
                prompt: card.prompt,
                answer: card.answer,
                position: index,
              })),
            },
          },
        });
      }

      if (file && document.ingestionStatus !== DocumentIngestionStatus.READY) {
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
        userId: appUser.id,
        documentId: document.id,
        metadata: {
          regenerated: Boolean(document.flashcardSet),
        },
      });
    });
  } catch (error) {
    return {
      message: getErrorMessage(error),
    };
  }

  revalidateFlashcardRoutes(document.id);
  redirect(
    `/documents/${document.id}?notice=${document.flashcardSet ? "flashcards-regenerated" : "flashcards-generated"}`,
  );
}
