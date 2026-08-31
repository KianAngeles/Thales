"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { prisma } from "@/src/lib/db/client";
import { requireOnboardedAppUser } from "@/src/server/auth/session";

export type CollectionFormState = {
  fieldErrors?: {
    name?: string;
  };
  message?: string;
};

function validateCollectionName(name: string): CollectionFormState | null {
  if (!name) {
    return { fieldErrors: { name: "Name is required." } };
  }

  if (name.length > 60) {
    return { fieldErrors: { name: "Keep the name under 60 characters." } };
  }

  return null;
}

export async function createCollectionAction(
  _prevState: CollectionFormState,
  formData: FormData,
): Promise<CollectionFormState> {
  const appUser = await requireOnboardedAppUser();
  const name = String(formData.get("name") ?? "").trim();

  const validationError = validateCollectionName(name);

  if (validationError) {
    return validationError;
  }

  try {
    await prisma.collection.create({
      data: {
        name,
        userId: appUser.id,
      },
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return {
        fieldErrors: { name: `You already have a collection named "${name}".` },
      };
    }

    return { message: "Could not create the collection. Try again in a moment." };
  }

  revalidatePath("/documents");
  return {};
}

export async function renameCollectionAction(
  _prevState: CollectionFormState,
  formData: FormData,
): Promise<CollectionFormState> {
  const appUser = await requireOnboardedAppUser();
  const collectionId = String(formData.get("collectionId") ?? "").trim();
  const name = String(formData.get("name") ?? "").trim();

  if (!collectionId) {
    return { message: "Collection reference is missing." };
  }

  const validationError = validateCollectionName(name);

  if (validationError) {
    return validationError;
  }

  try {
    const result = await prisma.collection.updateMany({
      where: {
        id: collectionId,
        userId: appUser.id,
      },
      data: {
        name,
      },
    });

    if (result.count === 0) {
      return { message: "Collection not found." };
    }
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return {
        fieldErrors: { name: `You already have a collection named "${name}".` },
      };
    }

    return { message: "Could not rename the collection. Try again in a moment." };
  }

  revalidatePath("/documents");
  return {};
}

export async function deleteCollectionAction(formData: FormData) {
  const appUser = await requireOnboardedAppUser();
  const collectionId = String(formData.get("collectionId") ?? "").trim();

  if (!collectionId) {
    return;
  }

  // Document.collectionId is a nullable SetNull relation, so the documents
  // in it are only un-grouped, never deleted. A collection quiz is the one
  // exception: it cascades away with the collection, since it has no meaning
  // without it. The library confirms before reaching this when one exists.
  await prisma.collection.deleteMany({
    where: {
      id: collectionId,
      userId: appUser.id,
    },
  });

  revalidatePath("/documents");
}
