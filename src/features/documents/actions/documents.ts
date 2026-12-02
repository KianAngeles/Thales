"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/src/lib/db/client";
import { requireOnboardedAppUser } from "@/src/server/auth/session";
import { resolveOwnedCollectionId } from "@/src/features/documents/server/collections";
import { createServerSupabaseClient } from "@/src/lib/supabase/server";
import { revalidateDocumentRoutes } from "@/src/features/documents/actions/revalidate";

export type DocumentFormState = {
  fieldErrors?: {
    title?: string;
    content?: string;
  };
  message?: string;
};

function normalizeDocumentInput(formData: FormData) {
  const title = String(formData.get("title") ?? "").trim();
  const content = String(formData.get("content") ?? "").trim();
  const documentId = String(formData.get("documentId") ?? "").trim();
  const collectionId = String(formData.get("collectionId") ?? "").trim() || null;

  return {
    title,
    content,
    documentId,
    collectionId,
  };
}

function validateDocumentInput(
  title: string,
  content: string,
  options?: {
    contentRequired?: boolean;
  },
): DocumentFormState | null {
  const fieldErrors: NonNullable<DocumentFormState["fieldErrors"]> = {};
  const contentRequired = options?.contentRequired ?? true;

  if (!title) {
    fieldErrors.title = "Title is required.";
  } else if (title.length > 120) {
    fieldErrors.title = "Keep the title under 120 characters.";
  }

  if (contentRequired && !content) {
    fieldErrors.content = "Content is required.";
  } else if (contentRequired && content.length < 40) {
    fieldErrors.content = "Content should be at least 40 characters long.";
  }

  return Object.keys(fieldErrors).length > 0 ? { fieldErrors } : null;
}

export async function createDocumentAction(
  _prevState: DocumentFormState,
  formData: FormData,
): Promise<DocumentFormState> {
  const appUser = await requireOnboardedAppUser();
  const { title, content, collectionId } = normalizeDocumentInput(formData);
  const validationError = validateDocumentInput(title, content, {
    contentRequired: true,
  });

  if (validationError) {
    return validationError;
  }

  const document = await prisma.document.create({
    data: {
      title,
      content,
      userId: appUser.id,
      collectionId: await resolveOwnedCollectionId(appUser.id, collectionId),
    },
    select: {
      id: true,
    },
  });

  revalidateDocumentRoutes(document.id);
  redirect(`/documents/${document.id}?notice=created`);
}

export async function updateDocumentAction(
  _prevState: DocumentFormState,
  formData: FormData,
): Promise<DocumentFormState> {
  const appUser = await requireOnboardedAppUser();
  const { documentId, title, content, collectionId } = normalizeDocumentInput(formData);

  if (!documentId) {
    return {
      message: "Document reference is missing.",
    };
  }

  const existingDocument = await prisma.document.findFirst({
    where: {
      id: documentId,
      userId: appUser.id,
    },
    select: {
      id: true,
      storagePath: true,
    },
  });

  if (!existingDocument) {
    return {
      message: "Document not found.",
    };
  }

  const validationError = validateDocumentInput(title, content, {
    contentRequired: !existingDocument.storagePath,
  });

  if (validationError) {
    return validationError;
  }

  const result = await prisma.document.updateMany({
    where: {
      id: documentId,
      userId: appUser.id,
    },
    data: {
      title,
      content,
      collectionId: await resolveOwnedCollectionId(appUser.id, collectionId),
    },
  });

  if (result.count === 0) {
    return {
      message: "Document not found.",
    };
  }

  revalidateDocumentRoutes(documentId);
  // Back to the tab the edit was made on: the document page reads ?view=,
  // and the notes form lives on Original.
  redirect(`/documents/${documentId}?view=original&notice=updated`);
}

/**
 * Renames one document from the Library panel.
 *
 * Called from the client like the move and bulk-delete actions below, so the
 * Library keeps its tab, search and selection; a form post would redirect
 * and lose them. The title rule is the one the notes form uses.
 */
export async function renameDocumentAction(
  documentId: string,
  rawTitle: string,
): Promise<{ error?: string }> {
  const appUser = await requireOnboardedAppUser();
  const title = String(rawTitle ?? "").trim();
  const invalid = validateDocumentInput(title, "", { contentRequired: false });

  if (invalid?.fieldErrors?.title) {
    return { error: invalid.fieldErrors.title };
  }

  const result = await prisma.document.updateMany({
    where: { id: String(documentId ?? ""), userId: appUser.id },
    data: { title },
  });

  if (result.count === 0) {
    return { error: "That document is no longer in your library." };
  }

  revalidateDocumentRoutes(documentId);

  return {};
}

export async function deleteDocumentAction(formData: FormData) {
  const appUser = await requireOnboardedAppUser();
  const documentId = String(formData.get("documentId") ?? "").trim();

  if (!documentId) {
    redirect("/library?notice=missing");
  }

  const existingDocument = await prisma.document.findFirst({
    where: {
      id: documentId,
      userId: appUser.id,
    },
    select: {
      id: true,
      storageBucket: true,
      storagePath: true,
    },
  });

  if (!existingDocument) {
    redirect("/library?notice=missing");
  }

  const result = await prisma.document.deleteMany({
    where: {
      id: documentId,
      userId: appUser.id,
    },
  });

  revalidateDocumentRoutes(documentId);

  if (result.count === 0) {
    redirect("/library?notice=missing");
  }

  if (existingDocument.storageBucket && existingDocument.storagePath) {
    const supabase = await createServerSupabaseClient();
    const { error } = await supabase.storage
      .from(existingDocument.storageBucket)
      .remove([existingDocument.storagePath]);

    if (error) {
      redirect("/library?notice=deleted-storage-warning");
    }
  }

  redirect("/library?notice=deleted");
}

/**
 * Files a batch of documents into a collection, or pulls them out of one.
 *
 * Called straight from the client rather than through a `<form>`, like
 * `deleteDocumentsAction` below: the library's search, status filter and
 * collection chip are local state, and a redirect would throw all of it away
 * mid-sort.
 */
export async function moveDocumentsToCollectionAction(
  documentIds: string[],
  collectionId: string | null,
): Promise<{ movedCount: number; error?: string }> {
  const appUser = await requireOnboardedAppUser();

  if (documentIds.length === 0) {
    return { movedCount: 0 };
  }

  // A null collection is a legitimate destination ("remove from collection"),
  // which is exactly what resolveOwnedCollectionId returns for an unknown or
  // foreign id too. Failing loudly here keeps a collection deleted in another
  // tab from silently un-grouping the whole selection instead.
  let targetCollectionId: string | null = null;

  if (collectionId) {
    targetCollectionId = await resolveOwnedCollectionId(appUser.id, collectionId);

    if (!targetCollectionId) {
      return {
        movedCount: 0,
        error: "That collection no longer exists. Refresh and try again.",
      };
    }
  }

  const moved = await prisma.document.updateMany({
    where: {
      id: {
        in: documentIds,
      },
      userId: appUser.id,
    },
    data: {
      collectionId: targetCollectionId,
    },
  });

  revalidatePath("/library");
  revalidatePath("/home");

  return { movedCount: moved.count };
}

export async function deleteDocumentsAction(
  documentIds: string[],
): Promise<{ deletedCount: number; storageWarningCount: number }> {
  const appUser = await requireOnboardedAppUser();

  if (documentIds.length === 0) {
    return { deletedCount: 0, storageWarningCount: 0 };
  }

  const ownedDocuments = await prisma.document.findMany({
    where: {
      id: {
        in: documentIds,
      },
      userId: appUser.id,
    },
    select: {
      id: true,
      storageBucket: true,
      storagePath: true,
    },
  });

  if (ownedDocuments.length === 0) {
    return { deletedCount: 0, storageWarningCount: 0 };
  }

  const ownedIds = ownedDocuments.map((document) => document.id);

  await prisma.document.deleteMany({
    where: {
      id: {
        in: ownedIds,
      },
      userId: appUser.id,
    },
  });

  let storageWarningCount = 0;
  const supabase = await createServerSupabaseClient();

  for (const document of ownedDocuments) {
    if (!document.storageBucket || !document.storagePath) {
      continue;
    }

    const { error } = await supabase.storage
      .from(document.storageBucket)
      .remove([document.storagePath]);

    if (error) {
      storageWarningCount += 1;
    }
  }

  revalidatePath("/library");
  revalidatePath("/home");

  return { deletedCount: ownedIds.length, storageWarningCount };
}
