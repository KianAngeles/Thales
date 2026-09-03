"use server";

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { requireOnboardedAppUser } from "@/src/server/auth/session";
import { MAX_ACTIVE_RESEARCH_PROJECTS } from "@/src/features/research/domain/limits";
import {
  archiveProjectSchema,
  createProjectSchema,
  deleteProjectSchema,
  renameProjectSchema,
} from "@/src/features/research/domain/schemas";
import {
  createProject,
  deleteProject,
  renameProject,
  setArchived,
} from "@/src/features/research/server/projects";

// Entry points, not logic: parse, confirm the caller, delegate, revalidate.
//
// Every one of these re-checks the session server-side. A Server Action is
// reachable by a direct POST without the form ever rendering, so the dialog
// having asked for a title is not evidence that anything was validated.

export type ResearchProjectFormState = {
  fieldErrors?: {
    title?: string;
    field?: string;
  };
  message?: string;
};

function toFieldErrors(
  issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>,
): ResearchProjectFormState {
  const fieldErrors: NonNullable<ResearchProjectFormState["fieldErrors"]> = {};

  for (const issue of issues) {
    const key = issue.path[0];

    // First message per field, matching how the auth forms surface theirs.
    if ((key === "title" || key === "field") && !fieldErrors[key]) {
      fieldErrors[key] = issue.message;
    }
  }

  return Object.keys(fieldErrors).length > 0
    ? { fieldErrors }
    : { message: "That project could not be saved." };
}

/** Optional selects are absent from FormData when untouched, not empty. */
function optionalField(formData: FormData, name: string) {
  const raw = formData.get(name);

  return typeof raw === "string" && raw.length > 0 ? raw : undefined;
}

export async function createResearchProjectAction(
  _prevState: ResearchProjectFormState,
  formData: FormData,
): Promise<ResearchProjectFormState> {
  const appUser = await requireOnboardedAppUser();
  const parsed = createProjectSchema.safeParse({
    title: String(formData.get("title") ?? ""),
    field: optionalField(formData, "field"),
    paperType: optionalField(formData, "paperType"),
    level: optionalField(formData, "level"),
    template: optionalField(formData, "template"),
    citationStyle: optionalField(formData, "citationStyle"),
  });

  if (!parsed.success) {
    return toFieldErrors(parsed.error.issues);
  }

  const result = await createProject(appUser.id, parsed.data);

  if (!result.ok) {
    // The create button is already disabled at the cap; this is the direct
    // POST, and the reason belongs in the response either way.
    return {
      message: `You can have ${MAX_ACTIVE_RESEARCH_PROJECTS} projects open at once. Archive one to start another.`,
    };
  }

  revalidatePath("/research");
  revalidatePath("/dashboard");
  redirect(`/research/${result.id}`);
}

export async function renameResearchProjectAction(
  _prevState: ResearchProjectFormState,
  formData: FormData,
): Promise<ResearchProjectFormState> {
  const appUser = await requireOnboardedAppUser();
  const parsed = renameProjectSchema.safeParse({
    projectId: String(formData.get("projectId") ?? ""),
    title: String(formData.get("title") ?? ""),
  });

  if (!parsed.success) {
    return toFieldErrors(parsed.error.issues);
  }

  // A miss means the id was stale or never this user's. Both answer the same
  // way a direct GET would, rather than confirming the project exists.
  if (!(await renameProject(appUser.id, parsed.data))) {
    notFound();
  }

  revalidateProjectRoutes(parsed.data.projectId);

  return {};
}

export async function setResearchProjectArchivedAction(
  _prevState: ResearchProjectFormState,
  formData: FormData,
): Promise<ResearchProjectFormState> {
  const appUser = await requireOnboardedAppUser();
  const parsed = archiveProjectSchema.safeParse({
    projectId: String(formData.get("projectId") ?? ""),
    // Sent explicitly by the form. Inferring the flip from stored state would
    // let a resubmit undo itself.
    archived: formData.get("archived") === "true",
  });

  if (!parsed.success) {
    return toFieldErrors(parsed.error.issues);
  }

  if (!(await setArchived(appUser.id, parsed.data))) {
    notFound();
  }

  revalidateProjectRoutes(parsed.data.projectId);

  return {};
}

export async function deleteResearchProjectAction(
  _prevState: ResearchProjectFormState,
  formData: FormData,
): Promise<ResearchProjectFormState> {
  const appUser = await requireOnboardedAppUser();
  const parsed = deleteProjectSchema.safeParse({
    projectId: String(formData.get("projectId") ?? ""),
  });

  if (!parsed.success) {
    return { message: "That project could not be deleted." };
  }

  if (!(await deleteProject(appUser.id, parsed.data))) {
    notFound();
  }

  revalidatePath("/research");
  revalidatePath("/dashboard");
  redirect("/research?notice=deleted");
}

/**
 * The three surfaces a project change shows on. Kept together so a new write
 * cannot revalidate two of them and quietly leave the third stale, which is
 * what `revalidateDocumentRoutes` exists to prevent for documents.
 */
function revalidateProjectRoutes(projectId: string) {
  revalidatePath("/research");
  revalidatePath(`/research/${projectId}`);
  revalidatePath("/dashboard");
}
