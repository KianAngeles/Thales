"use server";

import { revalidatePath } from "next/cache";
import { redirect, unstable_rethrow } from "next/navigation";
import { after } from "next/server";
import {
  ProgressEventType,
  ResearchSourceState,
} from "@prisma/client";
import { closeUploads } from "@/src/features/documents/server/pending-uploads";
import { requireOnboardedAppUser } from "@/src/server/auth/session";
import { MAX_SOURCE_UPLOAD_BATCH } from "@/src/features/research/domain/limits";
import {
  sourceCapMessage,
  summariseUpload,
  type UploadTally,
} from "@/src/features/research/domain/upload-summary";
import {
  manualSourceSchema,
  triageSchema,
} from "@/src/features/research/domain/schemas";
import { readOwnedProject } from "@/src/features/research/server/projects";
import {
  addUploadedSource,
  confirmMetadata,
  createManualSource,
  deleteSource,
  readOwnedSource,
  refreshAccessTier,
  reorderSources,
  setTriage,
} from "@/src/features/research/server/sources";
import type { UploadMergeOffer } from "@/src/features/research/server/scholar/upload-match";
import {
  fillDetailsForUpload,
  type UploadDetails,
} from "@/src/features/research/server/upload-details";
import { prisma } from "@/src/lib/db/client";
import { recordProgressEvent } from "@/src/server/progress";
import { toMessage } from "@/src/lib/errors";
import { UPLOAD_INTERRUPTED_MESSAGE } from "@/src/lib/storage/pdf-rules";

// Adding, confirming, triaging and ordering sources.
//
// Two things that spend an allowance live next door because everything about
// them (metering, the confirmation, the provider paths) follows from that:
// card generation in `actions/source-cards.ts`, and the priced AI details step
// in `actions/ai-source-details.ts`. Nothing in this file makes an AI call:
// uploads read free details.

export type SourceFormState = {
  message?: string;
  fieldErrors?: {
    title?: string;
    year?: string;
    exclusionReason?: string;
  };
  /** Set on a completed add, so the dialog can close and the row can focus. */
  sourceId?: string;
  saved?: boolean;
  mergeOffers?: UploadMergeOffer[];
  /** Every file that landed, with how its details were found, for the result view. */
  uploads?: UploadedFile[];
  /** What `message` was built from, so the form can add files it couldn't send. */
  tally?: UploadTally;
};

export type UploadedFile = { name: string; sourceId: string; details: UploadDetails };

function toFieldErrors(
  issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>,
): SourceFormState {
  const fieldErrors: NonNullable<SourceFormState["fieldErrors"]> = {};

  for (const issue of issues) {
    const key = issue.path[0];

    if (
      (key === "title" || key === "year" || key === "exclusionReason") &&
      !fieldErrors[key]
    ) {
      fieldErrors[key] = issue.message;
    }
  }

  return Object.keys(fieldErrors).length > 0
    ? { fieldErrors }
    : { message: "That source could not be saved." };
}

function optional(formData: FormData, name: string) {
  const raw = formData.get(name);

  return typeof raw === "string" && raw.length > 0 ? raw : undefined;
}

function readManualInput(formData: FormData) {
  const authorsRaw = formData.get("authors");
  let authors: unknown = undefined;

  // The form holds an author list in client state and sends it as one JSON
  // field. Unreadable JSON is treated as absent, which the schema defaults —
  // a broken hidden field should not cost the title typed beside it.
  if (typeof authorsRaw === "string" && authorsRaw.length > 0) {
    try {
      authors = JSON.parse(authorsRaw);
    } catch {
      authors = undefined;
    }
  }

  return {
    title: String(formData.get("title") ?? ""),
    authors,
    year: optional(formData, "year"),
    publication: optional(formData, "publication"),
    doi: optional(formData, "doi"),
    url: optional(formData, "url"),
    publisher: optional(formData, "publisher"),
    volume: optional(formData, "volume"),
    issue: optional(formData, "issue"),
    pages: optional(formData, "pages"),
    // Not whitespace-collapsed on the way in: the schema trims it and keeps
    // the paragraphs, because a flattened abstract is an unreadable one.
    abstract: optional(formData, "abstract"),
  };
}

export async function addManualSourceAction(
  _prevState: SourceFormState,
  formData: FormData,
): Promise<SourceFormState> {
  const appUser = await requireOnboardedAppUser();
  const projectId = String(formData.get("projectId") ?? "").trim();

  if (!projectId) {
    return { message: "Project reference is missing." };
  }

  const parsed = manualSourceSchema.safeParse(readManualInput(formData));

  if (!parsed.success) {
    return toFieldErrors(parsed.error.issues);
  }

  const project = await readOwnedProject(appUser.id, projectId);

  if (!project) {
    return { message: "That project could not be found." };
  }

  const result = await createManualSource(appUser.id, projectId, parsed.data);

  if (!result.ok) {
    return { message: sourceCapMessage() };
  }

  revalidatePath(`/research/${projectId}`);

  return { saved: true, sourceId: result.id };
}

/**
 * Adding one to ten PDFs in a single submission.
 *
 * The fan-out lives here rather than in `addUploadedSource`, which stays the
 * whole add-by-upload flow for exactly one file: the content hash, the dedupe
 * and the cap check are all per-file, and a second entry point taking a list
 * would be a second place for the cap to be missed.
 *
 * Sequential on purpose, twice over. `position` is assigned per insert from
 * the current maximum, so a parallel fan-out would interleave the batch and
 * land the papers in an order the student did not choose. And each file is
 * read into memory whole to be hashed, so ten 20 MB PDFs in flight together
 * is 200 MB this request has no reason to hold at once.
 */
export async function addUploadedSourceAction(
  _prevState: SourceFormState,
  formData: FormData,
): Promise<SourceFormState> {
  const appUser = await requireOnboardedAppUser();
  const projectId = String(formData.get("projectId") ?? "").trim();

  // Each upload's name is the `fileName` at the same place in the form. It only
  // names the file in the summary below. Paired before empty entries are
  // dropped, so that the two can't slip out of step.
  const names = formData.getAll("fileName");
  const files = formData
    .getAll("uploadId")
    .map((entry, index) => ({
      uploadId: typeof entry === "string" ? entry : "",
      name: String(names[index] || "A PDF"),
    }))
    .filter((file) => file.uploadId);

  /** Uploads that won't be finished stop counting. After the answer, which doesn't wait for it. */
  const closeUnfinished = (unfinished: typeof files) =>
    after(() => closeUploads(appUser.id, unfinished.map((file) => file.uploadId)));

  if (!projectId) {
    if (files.length > 0) closeUnfinished(files);
    return { message: "Project reference is missing." };
  }

  if (files.length === 0) {
    return { message: "Choose at least one PDF to upload." };
  }

  // Refused whole rather than truncated to the first ten, and refused here —
  // before the project read and before any file is touched.
  if (files.length > MAX_SOURCE_UPLOAD_BATCH) {
    closeUnfinished(files);
    return {
      message: `That is ${files.length} files. Add up to ${MAX_SOURCE_UPLOAD_BATCH} at a time.`,
    };
  }

  const project = await readOwnedProject(appUser.id, projectId).catch((error) => {
    closeUnfinished(files);
    throw error;
  });

  if (!project) {
    closeUnfinished(files);
    return { message: "That project could not be found." };
  }

  const mergeOffers: UploadMergeOffer[] = [];
  const addedIds: string[] = [];
  const uploads: UploadedFile[] = [];
  const duplicateNames: string[] = [];
  const problems: { name: string; message: string }[] = [];
  let firstDuplicateId: string | undefined;
  let capped = false;

  for (const [index, file] of files.entries()) {
    let result: Awaited<ReturnType<typeof addUploadedSource>>;

    // One file's unexpected error must not cost the others their report.
    // Closing leaves an upload alone that was already taken, so a PDF that was
    // saved before the error stays, and becomes a source when it is sent again.
    try {
      result = await addUploadedSource(appUser.id, projectId, { uploadId: file.uploadId });
    } catch (error) {
      try {
        unstable_rethrow(error);
      } catch (redirected) {
        closeUnfinished(files.slice(index));
        throw redirected;
      }
      console.warn(`[research.upload] could not add a PDF: ${toMessage(error)}`);
      closeUnfinished([file]);
      problems.push({ name: file.name, message: UPLOAD_INTERRUPTED_MESSAGE });
      continue;
    }

    if (result.ok) {
      addedIds.push(result.id);
      // Free and unmetered: the AI step is offered afterwards, with a price.
      // Behind its own try, because details are a nicety layered on the add.
      let details: UploadDetails = "none";
      try {
        details = await fillDetailsForUpload(appUser.id, result.id, {
          embeddedTitle: result.embeddedTitle ?? null,
          reused: result.reused,
        });
      } catch (error) {
        console.warn(
          `[research.upload] could not fill in details for ${result.id}: ${toMessage(error)}`,
        );
      }
      uploads.push({ name: file.name, sourceId: result.id, details });
      continue;
    }

    if (result.reason === "merge") {
      if (!mergeOffers.some((offer) => offer.documentId === result.offer.documentId)) mergeOffers.push(result.offer);
      continue;
    }

    if (result.reason === "duplicate") {
      // Not an error, exactly as in the single-file case. The PDF is already
      // here, and saying so beats a second row for one paper in the reference
      // list.
      duplicateNames.push(file.name);
      firstDuplicateId ??= result.sourceId;
      continue;
    }

    if (result.reason === "cap") {
      // The cap is a property of the project, not of this file: every file
      // after it fails the same way, so the loop stops rather than spending
      // nine more round trips to learn the same thing nine more times.
      capped = true;
      closeUnfinished(files.slice(index));
      break;
    }

    problems.push({ name: file.name, message: result.message });
  }

  if (addedIds.length > 0) {
    revalidatePath(`/research/${projectId}`);
  }

  const tally = { added: addedIds.length, total: files.length, duplicateNames, problems, capped };

  // `saved` is what closes the dialog, so it is set only when every file
  // landed. Anything less and the dialog holds with the summary on screen —
  // whatever did land is already behind it, and a batch that quietly swallowed
  // two duplicates would be the same silent loss the batch cap exists to stop.
  if (addedIds.length === files.length) {
    return { saved: true, sourceId: addedIds[0], uploads, tally };
  }

  return {
    message: summariseUpload(tally),
    tally,
    sourceId: addedIds[0] ?? firstDuplicateId,
    ...(mergeOffers.length ? { mergeOffers } : {}),
    ...(uploads.length ? { uploads } : {}),
  };
}

/**
 * The student confirming the citation, which is the only thing that verifies
 * it. Re-parsed here rather than trusted: the form is where they corrected
 * whatever the machine got wrong, and it is still a public endpoint.
 */
export async function confirmSourceMetadataAction(
  _prevState: SourceFormState,
  formData: FormData,
): Promise<SourceFormState> {
  const appUser = await requireOnboardedAppUser();
  const sourceId = String(formData.get("sourceId") ?? "").trim();

  if (!sourceId) {
    return { message: "Source reference is missing." };
  }

  const parsed = manualSourceSchema.safeParse(readManualInput(formData));

  if (!parsed.success) {
    return toFieldErrors(parsed.error.issues);
  }

  const source = await readOwnedSource(appUser.id, sourceId);

  if (!source) {
    return { message: "That source could not be found." };
  }

  if (!(await confirmMetadata(appUser.id, sourceId, parsed.data))) {
    return { message: "That source could not be found." };
  }

  // The tier is derived from what is stored, and this write can change one
  // of its inputs: pasting an abstract moves a source from METADATA_ONLY to
  // ABSTRACT_ONLY. Re-derived rather than computed here, so access-tier.ts
  // stays the only place a tier is decided.
  await refreshAccessTier(appUser.id, sourceId);

  revalidateSourceRoutes(source.projectId, sourceId);

  return { saved: true };
}

export async function setSourceTriageAction(
  _prevState: SourceFormState,
  formData: FormData,
): Promise<SourceFormState> {
  const appUser = await requireOnboardedAppUser();
  const parsed = triageSchema.safeParse({
    sourceId: String(formData.get("sourceId") ?? ""),
    state: optional(formData, "state"),
    relevance: optional(formData, "relevance"),
    exclusionReason: optional(formData, "exclusionReason"),
  });

  if (!parsed.success) {
    return toFieldErrors(parsed.error.issues);
  }

  const source = await readOwnedSource(appUser.id, parsed.data.sourceId);

  if (!source) {
    return { message: "That source could not be found." };
  }

  // Read before the write, because the event is the *transition*: re-saving
  // triage on a source read last week is not today's study activity, and
  // would light a streak square for a day nothing happened.
  const becameRead =
    parsed.data.state === ResearchSourceState.READ &&
    source.state !== ResearchSourceState.READ;

  if (!(await setTriage(appUser.id, parsed.data))) {
    return { message: "That source could not be found." };
  }

  if (becameRead) {
    // R2-19. Counts under streakCountsAs = "any" and never under "review"
    // — decision D6, with the narrowing itself in dashboard/server/streak.ts.
    //
    // In its own try: the student marked a source read, and that is what
    // they asked for. A progress row is bookkeeping and must not be able to
    // fail the thing it is keeping book on.
    try {
      await recordProgressEvent(prisma, {
        type: ProgressEventType.RESEARCH_SOURCE_READ,
        userId: appUser.id,
      });
    } catch (error) {
      console.warn(
        `[research.progress] could not record a source read: ${toMessage(error)}`,
      );
    }
  }

  revalidateSourceRoutes(source.projectId, parsed.data.sourceId);
  revalidatePath("/home");

  return { saved: true };
}

export async function reorderSourcesAction(
  _prevState: SourceFormState,
  formData: FormData,
): Promise<SourceFormState> {
  const appUser = await requireOnboardedAppUser();
  const projectId = String(formData.get("projectId") ?? "").trim();
  const rawOrder = String(formData.get("orderedIds") ?? "");

  if (!projectId) {
    return { message: "Project reference is missing." };
  }

  const orderedIds = rawOrder.split(",").filter((id) => id.length > 0);

  const refused = { message: "That order could not be saved. Reload and try again." };

  // A repeated id is refused before any database call.
  if (new Set(orderedIds).size !== orderedIds.length) {
    return refused;
  }

  // reorderSources checks the list is exactly the caller's sources in this
  // project, so an id that is not theirs is refused rather than reordered.
  if (!(await reorderSources(appUser.id, projectId, orderedIds))) {
    return refused;
  }
  revalidatePath(`/research/${projectId}`);

  return { saved: true };
}

export async function deleteSourceAction(
  _prevState: SourceFormState,
  formData: FormData,
): Promise<SourceFormState> {
  const appUser = await requireOnboardedAppUser();
  const sourceId = String(formData.get("sourceId") ?? "").trim();
  const projectId = String(formData.get("projectId") ?? "").trim();

  if (!sourceId || !projectId) {
    return { message: "Source reference is missing." };
  }

  if (!(await deleteSource(appUser.id, sourceId))) {
    return { message: "That source could not be found." };
  }

  revalidatePath(`/research/${projectId}`);

  // Redirected rather than returned, because this is reachable from the
  // source's own detail page — staying put would leave the student looking
  // at a route whose subject no longer exists. `redirect` throws, so nothing
  // below it runs and the callers that render a form state simply never see
  // one. Same shape as deleteResearchProjectAction.
  redirect(`/research/${projectId}?panel=sources`);
}

function revalidateSourceRoutes(projectId: string, sourceId: string) {
  revalidatePath(`/research/${projectId}`);
  revalidatePath(`/research/${projectId}/sources/${sourceId}`);
}
