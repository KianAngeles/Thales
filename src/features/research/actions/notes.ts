"use server";

import { revalidatePath } from "next/cache";
import { ResearchNoteKind } from "@prisma/client";
import { requireOnboardedAppUser } from "@/src/server/auth/session";
import { noteSchema } from "@/src/features/research/domain/schemas";
import { readOwnedProject } from "@/src/features/research/server/projects";
import {
  createNote,
  deleteNote,
  resolveNoteSource,
  updateNote,
} from "@/src/features/research/server/notes";

// The note boundary.
//
// Two checks live here rather than in the schema, and data-model.md §6 puts
// them here on purpose: whether a QUOTE has a source, and whether that source
// is really the caller's in this project. The first zod could do; the second
// needs the database, and doing one without the other would leave a rule that
// looks enforced and is not.

export type NoteFormState = {
  message?: string;
  fieldErrors?: {
    content?: string;
    sourceId?: string;
  };
  /** Set only on a completed write, so a composer knows to close. */
  saved?: boolean;
};

function toFieldErrors(
  issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>,
): NoteFormState {
  const fieldErrors: NonNullable<NoteFormState["fieldErrors"]> = {};

  for (const issue of issues) {
    const key = issue.path[0];

    if ((key === "content" || key === "sourceId") && !fieldErrors[key]) {
      fieldErrors[key] = issue.message;
    }
  }

  return Object.keys(fieldErrors).length > 0
    ? { fieldErrors }
    : { message: "That note could not be saved." };
}

function optional(formData: FormData, name: string) {
  const raw = formData.get(name);

  return typeof raw === "string" && raw.length > 0 ? raw : undefined;
}

export async function createNoteAction(
  _prevState: NoteFormState,
  formData: FormData,
): Promise<NoteFormState> {
  const appUser = await requireOnboardedAppUser();
  const projectId = String(formData.get("projectId") ?? "").trim();

  if (!projectId) {
    return { message: "Project reference is missing." };
  }

  const parsed = noteSchema.safeParse({
    kind: optional(formData, "kind"),
    content: String(formData.get("content") ?? ""),
    pageRef: optional(formData, "pageRef"),
    themeTag: optional(formData, "themeTag"),
    sourceId: optional(formData, "sourceId"),
  });

  if (!parsed.success) {
    return toFieldErrors(parsed.error.issues);
  }

  const project = await readOwnedProject(appUser.id, projectId);

  if (!project) {
    return { message: "That project could not be found." };
  }

  // Resolved rather than trusted. The id that goes in the row is the one the
  // database confirmed, not the one the form sent — a difference that only
  // shows up when they disagree, which is exactly the case worth covering.
  const source = await resolveNoteSource(
    appUser.id,
    projectId,
    parsed.data.sourceId,
  );

  if (parsed.data.sourceId && !source) {
    return {
      fieldErrors: {
        sourceId:
          "That source is not in this project, so a note cannot be attached to it.",
      },
    };
  }

  if (parsed.data.kind === ResearchNoteKind.QUOTE && !source) {
    // The schema already refuses a quote with no sourceId; this is the same
    // rule surviving a source that turned out not to exist for this caller.
    return {
      fieldErrors: {
        sourceId: "A quote has to say which source it came from.",
      },
    };
  }

  await createNote(appUser.id, projectId, {
    kind: parsed.data.kind,
    content: parsed.data.content,
    pageRef: parsed.data.pageRef,
    themeTag: parsed.data.themeTag,
    sourceId: source?.id ?? null,
  });

  revalidateProjectRoutes(projectId, source?.id);

  return { saved: true };
}

export async function updateNoteAction(
  _prevState: NoteFormState,
  formData: FormData,
): Promise<NoteFormState> {
  const appUser = await requireOnboardedAppUser();
  const noteId = String(formData.get("noteId") ?? "").trim();
  const projectId = String(formData.get("projectId") ?? "").trim();

  if (!noteId || !projectId) {
    return { message: "Note reference is missing." };
  }

  const parsed = noteSchema.safeParse({
    kind: optional(formData, "kind"),
    content: String(formData.get("content") ?? ""),
    pageRef: optional(formData, "pageRef"),
    themeTag: optional(formData, "themeTag"),
    // The note keeps whatever source it already had; changing which paper a
    // quotation came from is a different action, not an edit of its text.
    sourceId: optional(formData, "sourceId"),
  });

  if (!parsed.success) {
    return toFieldErrors(parsed.error.issues);
  }

  if (!(await updateNote(appUser.id, noteId, parsed.data))) {
    return { message: "That note could not be found." };
  }

  revalidateProjectRoutes(projectId, optional(formData, "sourceId"));

  return { saved: true };
}

export async function deleteNoteAction(
  _prevState: NoteFormState,
  formData: FormData,
): Promise<NoteFormState> {
  const appUser = await requireOnboardedAppUser();
  const noteId = String(formData.get("noteId") ?? "").trim();
  const projectId = String(formData.get("projectId") ?? "").trim();

  if (!noteId || !projectId) {
    return { message: "Note reference is missing." };
  }

  if (!(await deleteNote(appUser.id, noteId))) {
    return { message: "That note could not be found." };
  }

  revalidateProjectRoutes(projectId, optional(formData, "sourceId"));

  return { saved: true };
}

/** The project workspace, and the source detail when the note has one. */
function revalidateProjectRoutes(projectId: string, sourceId?: string) {
  revalidatePath(`/research/${projectId}`);

  if (sourceId) {
    revalidatePath(`/research/${projectId}/sources/${sourceId}`);
  }
}
