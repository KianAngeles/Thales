"use server";

import { revalidatePath } from "next/cache";
import { looksLikePaper, readHeaderDoi } from "@/src/features/research/domain/library-match";
import { OUTCOME_TEXT, type ImportStatus } from "@/src/features/research/domain/library-outcome";
import { addLibrarySource } from "@/src/features/research/server/add-library-source";
import {
  listLibraryForPicker, placeLibraryDocument, readSourcesForLibrary,
} from "@/src/features/research/server/library-candidates";
import { readOwnedProject } from "@/src/features/research/server/projects";
import { requireOnboardedAppUser } from "@/src/server/auth/session";
import { checkRateLimit, rateLimits } from "@/src/server/guards/rate-limit";
import { formatDisplayDateIn } from "@/src/ui/format/dates";

// Adding the student's own Library PDFs to a project. Free: no model, no credits.

export type LibraryPickerItem = {
  id: string;
  title: string;
  /** The day it was added, in the student's time zone. */
  addedOn: string;
  looksLikePaper: boolean;
  state: "addable" | "in-project" | "still-reading";
};

export type LibraryAddState = { message?: string; added?: number; /** True when every chosen document landed, so the dialog can close. */ saved?: boolean };

/** Most documents one submission may add. */
const MAX_DOCUMENTS_PER_ADD = 50;

export async function listLibraryForProjectAction(projectId: string): Promise<LibraryPickerItem[]> {
  const user = await requireOnboardedAppUser();
  const project = await readOwnedProject(user.id, projectId);
  if (!project || project.archivedAt) return [];

  const rows = await listLibraryForPicker(user.id);
  // Only the 4,000-character opening is ever read: for the tag and the DOI.
  const dois = new Map(rows.map((row) => [row.id, row.opening ? readHeaderDoi(row.opening) : null]));
  const sources = await readSourcesForLibrary(
    user.id, projectId, rows.map((row) => row.id), [...new Set([...dois.values()].filter((doi): doi is string => !!doi))],
  );

  return rows.map((row) => {
    const placed = placeLibraryDocument(sources, row.id, dois.get(row.id) ?? null);
    const state: LibraryPickerItem["state"] = placed?.state === "in-project"
      ? "in-project"
      : row.extractionStatus === "PENDING" ? "still-reading" : "addable";
    return {
      id: row.id,
      title: row.title,
      addedOn: formatDisplayDateIn(row.createdAt, user.timeZone),
      looksLikePaper: row.extractionStatus === "READY" && !!row.opening && looksLikePaper(row.opening),
      state,
    };
  });
}

export async function addFromLibraryAction(_previous: LibraryAddState, formData: FormData): Promise<LibraryAddState> {
  const user = await requireOnboardedAppUser();
  const projectId = String(formData.get("projectId") ?? "").trim();
  if (!projectId) return { message: "Project reference is missing." };

  const ids = [...new Set(
    formData.getAll("documentId").filter((entry): entry is string => typeof entry === "string" && entry.length > 0),
  )].slice(0, MAX_DOCUMENTS_PER_ADD);
  if (ids.length === 0) return { message: "Choose at least one document to add." };

  const project = await readOwnedProject(user.id, projectId);
  if (!project) return { message: "That project could not be found." };
  if (project.archivedAt) return { message: "Restore this project before adding sources." };

  // The same budget as the chat import, so this path cannot add without limit.
  const limit = await checkRateLimit(rateLimits.researchImport, user.id);
  if (!limit.ok) return { message: "Too many imports. Try again later." };

  // Sequential: source positions are assigned per insert, and the first cap ends the run.
  const outcomes = new Map<string, number>();
  let added = 0;
  for (const documentId of ids) {
    const result = await addLibrarySource(user.id, projectId, documentId);
    const label = OUTCOME_TEXT[result.status satisfies ImportStatus];
    outcomes.set(label, (outcomes.get(label) ?? 0) + 1);
    if (result.status === "added" || result.status === "merged") added += 1;
    if (result.status === "cap") break;
  }

  if (added > 0) revalidatePath(`/research/${projectId}`);

  const message = [...outcomes].map(([label, count]) => `${label}: ${count}.`).join(" ");
  return { added, message, ...(added === ids.length ? { saved: true } : {}) };
}
