"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/app/_lib/prisma";
import { requireOnboardedAppUser } from "@/app/_lib/auth/session";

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

  return {
    title,
    content,
    documentId,
  };
}

function validateDocumentInput(
  title: string,
  content: string,
): DocumentFormState | null {
  const fieldErrors: NonNullable<DocumentFormState["fieldErrors"]> = {};

  if (!title) {
    fieldErrors.title = "Title is required.";
  } else if (title.length > 120) {
    fieldErrors.title = "Keep the title under 120 characters.";
  }

  if (!content) {
    fieldErrors.content = "Content is required.";
  } else if (content.length < 40) {
    fieldErrors.content = "Content should be at least 40 characters long.";
  }

  return Object.keys(fieldErrors).length > 0 ? { fieldErrors } : null;
}

function revalidateDocumentRoutes(documentId?: string) {
  revalidatePath("/documents");
  revalidatePath("/dashboard");

  if (documentId) {
    revalidatePath(`/documents/${documentId}`);
  }
}

export async function createDocumentAction(
  _prevState: DocumentFormState,
  formData: FormData,
): Promise<DocumentFormState> {
  const appUser = await requireOnboardedAppUser();
  const { title, content } = normalizeDocumentInput(formData);
  const validationError = validateDocumentInput(title, content);

  if (validationError) {
    return validationError;
  }

  const document = await prisma.document.create({
    data: {
      title,
      content,
      userId: appUser.id,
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
  const { documentId, title, content } = normalizeDocumentInput(formData);
  const validationError = validateDocumentInput(title, content);

  if (!documentId) {
    return {
      message: "Document reference is missing.",
    };
  }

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
    },
  });

  if (result.count === 0) {
    return {
      message: "Document not found.",
    };
  }

  revalidateDocumentRoutes(documentId);
  redirect(`/documents/${documentId}?notice=updated`);
}

export async function deleteDocumentAction(formData: FormData) {
  const appUser = await requireOnboardedAppUser();
  const documentId = String(formData.get("documentId") ?? "").trim();

  if (!documentId) {
    redirect("/documents?notice=missing");
  }

  const result = await prisma.document.deleteMany({
    where: {
      id: documentId,
      userId: appUser.id,
    },
  });

  revalidateDocumentRoutes(documentId);

  if (result.count === 0) {
    redirect("/documents?notice=missing");
  }

  redirect("/documents?notice=deleted");
}
