"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  DocumentExtractionStatus,
  ProgressEventType,
  ResearchSourceState,
  UsageFeature,
} from "@prisma/client";
import { requireOnboardedAppUser } from "@/src/server/auth/session";
import { estimateGeneration } from "@/src/features/usage/domain/estimates";
import { runMetered } from "@/src/features/usage/server/meter";
import { MAX_SOURCES_PER_PROJECT } from "@/src/features/research/domain/limits";
import {
  manualSourceSchema,
  triageSchema,
} from "@/src/features/research/domain/schemas";
import { readOwnedProject } from "@/src/features/research/server/projects";
import {
  addUploadedSource,
  applyExtractedMetadata,
  confirmMetadata,
  createManualSource,
  deleteSource,
  readOwnedSource,
  refreshAccessTier,
  reorderSources,
  setTriage,
} from "@/src/features/research/server/sources";
import { extractSourceMetadata } from "@/src/features/research/server/metadata-extraction";
import { readPreferences } from "@/src/features/settings/server/read";
import { prisma } from "@/src/lib/db/client";
import { recordProgressEvent } from "@/src/server/progress";
import { toMessage } from "@/src/lib/errors";

// Adding, confirming, triaging and ordering sources.
//
// Card generation lives next door in `actions/source-cards.ts`, because it is
// the only one of these that spends an allowance and everything about it —
// metering, the confirmation, the two provider paths — follows from that.
// Nothing in this file makes an AI call except the optional metadata pass,
// which is not allowed to matter.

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
};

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

function capMessage() {
  return `This project already has ${MAX_SOURCES_PER_PROJECT} sources, which is the limit. Remove one before adding another.`;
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
    return { message: capMessage() };
  }

  revalidatePath(`/research/${projectId}`);

  return { saved: true, sourceId: result.id };
}

export async function addUploadedSourceAction(
  _prevState: SourceFormState,
  formData: FormData,
): Promise<SourceFormState> {
  const appUser = await requireOnboardedAppUser();
  const projectId = String(formData.get("projectId") ?? "").trim();

  if (!projectId) {
    return { message: "Project reference is missing." };
  }

  const project = await readOwnedProject(appUser.id, projectId);

  if (!project) {
    return { message: "That project could not be found." };
  }

  const result = await addUploadedSource(appUser.id, projectId, formData);

  if (!result.ok) {
    if (result.reason === "cap") {
      return { message: capMessage() };
    }

    if (result.reason === "duplicate") {
      // Not an error. The PDF is already here, and saying so beats a second
      // row for one paper in the reference list.
      return {
        message: "That PDF is already a source in this project.",
        sourceId: result.sourceId,
      };
    }

    return { message: result.message };
  }

  await fillInMetadata(appUser.id, appUser.timeZone, result.id);

  revalidatePath(`/research/${projectId}`);

  return { saved: true, sourceId: result.id };
}

/**
 * The optional metadata pass, behind its own try.
 *
 * The upload is what the student asked for, and this is a nicety layered on
 * top — so it is not allowed to fail the add, and every failure here is
 * swallowed after being logged. `architecture.md` §3 property 4 is why it
 * touches no Gemini request and never retries; this is only the part that
 * makes sure it cannot take the upload down with it.
 *
 * It is metered all the same. Property 4 decides which provider a background
 * call may spend, not whether the spend is counted — obligation 6 in §2 has
 * no exception, and an unmetered call is a hole in the allowance that is
 * invisible until someone audits the numbers. Metering it is also what makes
 * the swallowed-failure rule cover a UsageLimitError.
 *
 * Nothing it writes is trusted: `applyExtractedMetadata` sets
 * `metadataVerified: false` and has no parameter that could say otherwise. The
 * citation renders as unconfirmed until a person confirms it.
 */
async function fillInMetadata(
  userId: string,
  timeZone: string | null | undefined,
  sourceId: string,
) {
  try {
    const source = await readOwnedSource(userId, sourceId);

    // No document means no provider call, so no hold either: reserving
    // credits to discover there is nothing to read would charge for
    // silence.
    if (!source?.document) {
      return;
    }

    const metered = await runMetered(
      {
        userId,
        timeZone,
        feature: UsageFeature.RESEARCH_SOURCE_METADATA,
        estimate: estimateGeneration({ documents: [], structured: true }),
      },
      async () =>
        extractSourceMetadata(
          {
            extractedText: source.document?.extractedText ?? null,
            extractionStatus:
              source.document?.extractionStatus ??
              DocumentExtractionStatus.FAILED,
            fileNameTitle: source.title,
            embeddedTitle: null,
          },
          (await readPreferences(userId)).preferredProvider,
        ),
    );

    if (!metered.value) {
      return;
    }

    await applyExtractedMetadata(userId, sourceId, metered.value);

    // Same reason as the confirm path. Extraction does not read an abstract
    // today, so this is a no-op in practice — but the tier is derived from
    // stored state, and every write that touches that state re-derives it
    // rather than each caller deciding whether it needs to.
    await refreshAccessTier(userId, sourceId);
  } catch (error) {
    // Swallowed on purpose, and that now covers a UsageLimitError too: the
    // student asked for the upload, not for this. Running out of credits
    // mid-afternoon should cost them a filled-in citation, never the PDF.
    console.warn(
      `[research.metadata] could not fill in metadata for ${sourceId}: ${toMessage(error)}`,
    );
  }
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
  revalidatePath("/dashboard");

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

  // Every statement carries userId and projectId, so an id that is not the
  // caller's updates nothing rather than reordering a stranger's library.
  await reorderSources(appUser.id, projectId, orderedIds);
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
  redirect(`/research/${projectId}?tab=sources`);
}

function revalidateSourceRoutes(projectId: string, sourceId: string) {
  revalidatePath(`/research/${projectId}`);
  revalidatePath(`/research/${projectId}/sources/${sourceId}`);
}
