"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { DocumentOrigin } from "@prisma/client";
import { closeUploads } from "@/src/features/documents/server/pending-uploads";
import { finishPdfUpload } from "@/src/features/documents/server/uploads";
import { requireOnboardedAppUser } from "@/src/server/auth/session";
import { readOwnedProject } from "@/src/features/research/server/projects";
import { prisma } from "@/src/lib/db/client";
import { findDiscoveredUploadMatch } from "@/src/features/research/server/scholar/upload-match";
import { createSourceFromDocument, readOwnedSource } from "@/src/features/research/server/sources";
import { attachScholarDocument } from "@/src/features/research/server/scholar/import-source";

type ScholarUploadState = { message?: string; saved?: boolean; /** On a save: whether the PDF had readable text. */ textExtracted?: boolean };

export async function attachScholarPdfAction(_previous: ScholarUploadState, form: FormData): Promise<ScholarUploadState> {
  const user = await requireOnboardedAppUser();
  const projectId = String(form.get("projectId") ?? "");
  const sourceId = String(form.get("sourceId") ?? "");
  const uploadId = String(form.get("uploadId") ?? "");
  /** The upload won't be finished, so it stops counting. After the answer, which doesn't wait for it. */
  const close = () => {
    if (uploadId) after(() => closeUploads(user.id, [uploadId]));
  };
  const refuse = (message: string) => {
    close();
    return { message };
  };
  const [project, source] = await Promise.all([
    readOwnedProject(user.id, projectId), readOwnedSource(user.id, sourceId),
  ]).catch((error) => {
    close();
    throw error;
  });
  if (!project || !source || source.projectId !== projectId) return refuse("Source not found.");
  if (project.archivedAt) return refuse("Restore this project before attaching a PDF.");
  if (source.access === "FULL_TEXT") return refuse("This source already has a readable PDF.");

  if (!uploadId) return { message: "Choose a PDF to attach." };
  const result = await finishPdfUpload({ uploadId, title: source.title.slice(0, 120), origin: DocumentOrigin.RESEARCH_SOURCE });
  if (result.status === "error") return { message: result.message };
  if (result.status === "invalid") return { message: result.fieldErrors.file ?? "Choose a readable PDF." };

  const access = await attachScholarDocument(user.id, projectId, sourceId, result.documentId);
  if (!access) return { message: "This PDF could not be linked. It may already belong to another source." };
  revalidatePath("/research/" + projectId);
  revalidatePath("/research/" + projectId + "/sources/" + sourceId);
  return { saved: true, textExtracted: access === "FULL_TEXT", message: access === "FULL_TEXT" ? "PDF attached." : "PDF attached. Its text could not be extracted." };
}

export async function resolveScholarUploadAction(_previous: ScholarUploadState, form: FormData): Promise<ScholarUploadState> {
  const user = await requireOnboardedAppUser();
  const projectId = String(form.get("projectId") ?? "");
  const sourceId = String(form.get("sourceId") ?? "");
  const documentId = String(form.get("documentId") ?? "");
  const choice = form.get("choice");
  if (choice !== "attach" && choice !== "separate") return { message: "Choose how to save this PDF." };

  const [project, document] = await Promise.all([
    readOwnedProject(user.id, projectId),
    prisma.document.findFirst({
      where: { id: documentId, userId: user.id, sourceType: "PDF", origin: "RESEARCH_SOURCE" },
      select: { id: true, title: true, extractionStatus: true, extractedText: true },
    }),
  ]);
  if (!project || project.archivedAt || !document) return { message: "The upload or project is unavailable." };

  const offer = await findDiscoveredUploadMatch(user.id, projectId, document);
  if (choice === "attach") {
    if (offer?.sourceId !== sourceId) return { message: "The matching source changed. Open the source and attach the PDF there." };
    const access = await attachScholarDocument(user.id, projectId, sourceId, documentId);
    if (!access) return { message: "This PDF could not be linked. It may already belong to another source." };
    revalidatePath("/research/" + projectId + "/sources/" + sourceId);
  } else {
    const added = await createSourceFromDocument(user.id, {
      projectId, documentId, title: document.title, extractionStatus: document.extractionStatus,
    });
    if (!added.ok && added.reason === "cap") return { message: "This project has reached its source limit." };
  }

  revalidatePath("/research/" + projectId);
  return { saved: true, message: choice === "attach" ? "PDF linked to the existing source." : "PDF saved as a separate source." };
}
