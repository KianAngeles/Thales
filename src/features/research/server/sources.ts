import "server-only";

import { cache } from "react";
import {
  DocumentExtractionStatus,
  DocumentOrigin,
  Prisma,
  ResearchSourceOrigin,
  type AiProvider,
  type ResearchSourceAccess,
} from "@prisma/client";
import { prisma } from "@/src/lib/db/client";
import { finishPdfUpload } from "@/src/features/documents/server/uploads";
import { documentGroundingSelect } from "@/src/features/documents/server/grounding";
import { buildScannedPdfMessage } from "@/src/lib/ai/grounding/fallback";
import { MAX_SOURCES_PER_PROJECT } from "@/src/features/research/domain/limits";
import { CARD_RULES_VERSION, type CardTimes } from "@/src/features/research/domain/source-card";
import type {
  ManualSourceInput,
  TriageInput,
} from "@/src/features/research/domain/schemas";
import { deriveAccessTier } from "@/src/features/research/server/access-tier";
import { sourcePositionSql } from "@/src/features/research/server/renumber";
import { findDiscoveredUploadMatch, type UploadMergeOffer } from "@/src/features/research/server/scholar/upload-match";

// The source library.
//
// Every query filters on `userId` **directly**, never through
// `project: { userId }`. Reaching ownership through the relation would be
// correct today and wrong the first time a source can move between projects —
// and per the security notes in §5 of the roadmap, the nested case is the one
// that gets missed. The writes use `updateMany`/`deleteMany` for the reason
// `projects.ts` gives: the unique-argument forms take only the id, so scoping
// to the caller would need a separate read, and a read-then-write is a hole.

const sourceListSelect = {
  id: true,
  title: true,
  authors: true,
  year: true,
  publication: true,
  publisher: true,
  volume: true,
  issue: true,
  pages: true,
  doi: true,
  url: true,
  metadataVerified: true,
  origin: true,
  access: true,
  state: true,
  relevance: true,
  exclusionReason: true,
  position: true,
  projectId: true,
  documentId: true,
  cardGeneratedAt: true,
  cardDegradedGrounding: true,
  cardPartialRead: true,
  cardEditedAt: true,
  updatedAt: true,
  // The card itself, which R3 needs: the literature matrix is a pure
  // derivation from these, and it renders from the same list query the Sources
  // tab already runs rather than a second one. R2 left it out because the row
  // showed none of it — at fifty sources this is ~100 kB, which is the price
  // of a matrix that costs no AI call and no extra round trip.
  sourceCard: true,
  // Just enough of the document for the row to say why its card action is
  // disabled. §5 wants a scanned PDF surfaced at add time, which means the
  // list itself has to know, not only the detail page.
  document: { select: { extractionStatus: true } },
} as const;

const sourceDetailSelect = {
  ...sourceListSelect,
  abstract: true,
  externalSource: true,
  externalFetchedAt: true,
  sourceCard: true,
  cardModel: true,
  cardProvider: true,
  createdAt: true,
  // The grounding select rather than a narrower one of our own: the direct
  // Gemini read hands this row straight to buildDocumentGroundingContext, and
  // a select that merely looked sufficient would fail at the call site with
  // the PDF already half-fetched.
  document: {
    select: {
      ...documentGroundingSelect,
      extractionCharCount: true,
      // Only to price a card read from the whole PDF.
      fileSizeBytes: true,
    },
  },
} as const;

export async function listSources(userId: string, projectId: string) {
  return prisma.researchSource.findMany({
    where: { projectId, userId },
    orderBy: { position: "asc" },
    select: sourceListSelect,
  });
}

export async function getOwnedSource(userId: string, sourceId: string) {
  return prisma.researchSource.findFirst({
    where: { id: sourceId, userId },
    select: sourceDetailSelect,
  });
}

/** Request-scoped, so a detail route and its panels query once. */
export const readOwnedSource = cache(getOwnedSource);

export async function countSources(userId: string, projectId: string) {
  return prisma.researchSource.count({ where: { projectId, userId } });
}

export type CreateSourceResult =
  | { ok: true; id: string }
  | { ok: false; reason: "cap" }
  | { ok: false; reason: "duplicate"; sourceId: string };

/**
 * Where the next source sits in the list.
 *
 * `@@unique([projectId, position])` means two adds landing in the same
 * millisecond can collide, and the loser gets a P2002 the action surfaces as a
 * retry. That is the same trade `createProject` makes with its cap: the pooler
 * cannot hold the lock that would prevent it, and position is a display order
 * rather than an invariant anything depends on.
 */
async function nextPosition(userId: string, projectId: string) {
  const result = await prisma.researchSource.aggregate({
    where: { projectId, userId },
    _max: { position: true },
  });

  return (result._max.position ?? -1) + 1;
}

/**
 * A source the student typed in: a book, a website, an interview.
 *
 * No document behind it, so `deriveAccessTier` returns METADATA_ONLY and the
 * tier is written rather than assumed — this module never picks a tier itself.
 */
export async function createManualSource(
  userId: string,
  projectId: string,
  input: ManualSourceInput,
): Promise<CreateSourceResult> {
  if ((await countSources(userId, projectId)) >= MAX_SOURCES_PER_PROJECT) {
    return { ok: false, reason: "cap" };
  }

  const source = await prisma.researchSource.create({
    data: {
      projectId,
      userId,
      title: input.title,
      authors: input.authors,
      year: input.year,
      publication: input.publication,
      doi: input.doi,
      url: input.url,
      publisher: input.publisher,
      volume: input.volume,
      issue: input.issue,
      pages: input.pages,
      abstract: input.abstract || null,
      origin: ResearchSourceOrigin.MANUAL,
      // Typed in a hurry is not confirmed either. The reference list renders
      // it as unconfirmed until someone says otherwise.
      metadataVerified: false,
      access: deriveAccessTier({
        documentId: null,
        extractionStatus: null,
        // A hand-entered source with a pasted abstract is ABSTRACT_ONLY, not
        // METADATA_ONLY. Derived here rather than assumed, like everywhere
        // else that writes this column.
        abstract: input.abstract || null,
      }),
      position: await nextPosition(userId, projectId),
    },
    select: { id: true },
  });

  return { ok: true, id: source.id };
}

/**
 * A source backed by an uploaded PDF.
 *
 * The tier comes from `deriveAccessTier` and nothing else, so a scanned PDF
 * lands at METADATA_ONLY with its citation intact rather than being refused —
 * the paper was still read, and it still belongs in the reference list.
 */
export async function createSourceFromDocument(
  userId: string,
  input: {
    projectId: string;
    documentId: string;
    title: string;
    extractionStatus: DocumentExtractionStatus;
    abstract?: string | null;
  },
): Promise<CreateSourceResult> {
  if ((await countSources(userId, input.projectId)) >= MAX_SOURCES_PER_PROJECT) {
    return { ok: false, reason: "cap" };
  }

  // The upload path reuses a Document by content hash, so re-adding the same
  // PDF to the same project would otherwise put one paper in the reference
  // list twice. §5's duplicate case: say so rather than creating a second row.
  const existing = await prisma.researchSource.findFirst({
    where: { projectId: input.projectId, documentId: input.documentId, userId },
    select: { id: true },
  });

  if (existing) {
    return { ok: false, reason: "duplicate", sourceId: existing.id };
  }

  const source = await prisma.researchSource.create({
    data: {
      projectId: input.projectId,
      userId,
      documentId: input.documentId,
      title: input.title,
      abstract: input.abstract ?? null,
      origin: ResearchSourceOrigin.UPLOAD,
      metadataVerified: false,
      access: deriveAccessTier({
        documentId: input.documentId,
        extractionStatus: input.extractionStatus,
        abstract: input.abstract ?? null,
      }),
      position: await nextPosition(userId, input.projectId),
    },
    select: { id: true },
  });

  return { ok: true, id: source.id };
}

export type AddUploadedSourceResult =
  | Exclude<CreateSourceResult, { ok: true }>
  | { ok: true; id: string; embeddedTitle?: string; reused?: boolean }
  | { ok: false; reason: "merge"; offer: UploadMergeOffer }
  | { ok: false; reason: "upload"; message: string }
  | { ok: false; reason: "invalid"; message: string };

/**
 * The whole add-by-upload flow, in one call.
 *
 * Reuses `finishPdfUpload` rather than repeating it: the 20 MB cap, the
 * student's space, content hashing, dedupe, and the extraction pass are the
 * existing pipeline, unchanged. The only thing this adds is the
 * `DocumentOrigin.RESEARCH_SOURCE` tag from decision D1, which is what keeps
 * forty papers out of the student's own document library.
 */
export async function addUploadedSource(
  userId: string,
  projectId: string,
  file: { uploadId: string; title?: string },
): Promise<AddUploadedSourceResult> {
  // Checked before the upload is finished. At the cap, the caller closes it.
  if ((await countSources(userId, projectId)) >= MAX_SOURCES_PER_PROJECT) {
    return { ok: false, reason: "cap" };
  }

  const upload = await finishPdfUpload({ ...file, origin: DocumentOrigin.RESEARCH_SOURCE });

  if (upload.status === "invalid") {
    return {
      ok: false,
      reason: "invalid",
      message:
        upload.fieldErrors.file ??
        upload.fieldErrors.title ??
        "Choose a PDF file to upload.",
    };
  }

  if (upload.status === "error") {
    return { ok: false, reason: "upload", message: upload.message };
  }

  // Read back rather than trusted from the upload result: the extraction
  // status decides the tier, and the row is the only thing that knows it —
  // a reused document was extracted on some earlier upload.
  const document = await prisma.document.findFirst({
    where: { id: upload.documentId, userId },
    select: { id: true, title: true, extractionStatus: true, extractedText: true },
  });

  if (!document) {
    return {
      ok: false,
      reason: "upload",
      message: "The upload finished but the document could not be read back.",
    };
  }

  const offer = await findDiscoveredUploadMatch(userId, projectId, document);
  if (offer) return { ok: false, reason: "merge", offer };

  const created = await createSourceFromDocument(userId, {
    projectId,
    documentId: document.id,
    title: document.title,
    extractionStatus: document.extractionStatus,
  });

  // Only a file this upload extracted has one; a reused document keeps none,
  // and the heading and file-name fallbacks apply instead.
  if (!created.ok) return created;
  // A reused document may carry a title the student chose, which the details
  // step must not overwrite with a guess.
  return {
    ...created,
    ...(upload.embeddedTitle ? { embeddedTitle: upload.embeddedTitle } : {}),
    ...(upload.reused ? { reused: true } : {}),
  };
}

/**
 * Auto-filled metadata, written without a claim that it is right.
 *
 * `metadataVerified` is left false on purpose and is not a parameter: this
 * function is the machine-filled path, and only a student confirming the form
 * flips that flag. A wrong auto-filled citation is worse than a blank one.
 */
export async function applyExtractedMetadata(
  userId: string,
  sourceId: string,
  metadata: {
    title: string;
    authors: { family: string; given: string }[];
    year: number | null;
    publication: string;
    doi: string;
  },
): Promise<boolean> {
  const result = await prisma.researchSource.updateMany({
    // The write is conditional, and not by a parameter: the student may confirm
    // or fill in this source while an AI pass is still running, and what they
    // wrote must never be overwritten. Matches only a source that is still
    // unconfirmed and has no authors, year or DOI.
    where: {
      id: sourceId,
      userId,
      metadataVerified: false,
      year: null,
      OR: [{ doi: null }, { doi: "" }],
      AND: [{ OR: [{ authors: { equals: Prisma.DbNull } }, { authors: { equals: [] } }] }],
    },
    data: {
      title: metadata.title,
      authors: metadata.authors,
      year: metadata.year,
      publication: metadata.publication,
      doi: metadata.doi,
      metadataVerified: false,
    },
  });

  return result.count > 0;
}

/** The student confirming the citation, which is the only thing that verifies it. */
export async function confirmMetadata(
  userId: string,
  sourceId: string,
  input: ManualSourceInput,
): Promise<boolean> {
  const result = await prisma.researchSource.updateMany({
    where: { id: sourceId, userId },
    data: {
      title: input.title,
      authors: input.authors,
      year: input.year,
      publication: input.publication,
      doi: input.doi,
      url: input.url,
      publisher: input.publisher,
      volume: input.volume,
      issue: input.issue,
      pages: input.pages,
      abstract: input.abstract || null,
      metadataVerified: true,
    },
  });

  return result.count > 0;
}

export async function setTriage(
  userId: string,
  input: TriageInput,
): Promise<boolean> {
  const result = await prisma.researchSource.updateMany({
    where: { id: input.sourceId, userId },
    data: {
      state: input.state,
      relevance: input.relevance,
      exclusionReason: input.exclusionReason,
    },
  });

  return result.count > 0;
}

export async function deleteSource(
  userId: string,
  sourceId: string,
): Promise<boolean> {
  const result = await prisma.researchSource.deleteMany({
    where: { id: sourceId, userId },
  });

  return result.count > 0;
}

/**
 * Re-derive and store the tier for one source.
 *
 * The database trigger forces the floor when a document disappears, which
 * keeps the row honest but deliberately under-claims: a source that kept its
 * abstract is really ABSTRACT_ONLY. This is what puts it back, and it is also
 * what runs when an extraction finishes after the source was created.
 */
export async function refreshAccessTier(
  userId: string,
  sourceId: string,
): Promise<boolean> {
  const source = await prisma.researchSource.findFirst({
    where: { id: sourceId, userId },
    select: {
      id: true,
      abstract: true,
      documentId: true,
      document: { select: { extractionStatus: true } },
    },
  });

  if (!source) {
    return false;
  }

  const result = await prisma.researchSource.updateMany({
    where: { id: sourceId, userId },
    data: {
      access: deriveAccessTier({
        documentId: source.documentId,
        extractionStatus: source.document?.extractionStatus ?? null,
        abstract: source.abstract,
      }),
    },
  });

  return result.count > 0;
}

/**
 * Renumber the list in two set-based statements (`sourcePositionSql`): every
 * moving source parked below zero, then all final positions. The unique index
 * checks each row, so writing final positions directly would collide on a
 * swap even inside a transaction.
 *
 * Current positions are read first, so only the sources that move are written
 * (a one-row move touches the rows between its two places, not the list).
 *
 * The array form of `$transaction`, per data-model.md §7: the transaction
 * pooler makes the interactive callback form unsafe, and this is a batched
 * statement set rather than a session. Every statement, and the read, carries
 * `userId` and `projectId`, so an id belonging to someone else updates nothing
 * instead of reordering their library.
 */
export async function reorderSources(
  userId: string,
  projectId: string,
  orderedIds: string[],
): Promise<boolean> {
  // Every source of the project, not only the ones named: the order must be
  // exactly that set, so a short, padded or foreign list writes nothing.
  const rows = await prisma.researchSource.findMany({
    where: { userId, projectId },
    select: { id: true, position: true },
  });
  const known = new Set(rows.map(({ id }) => id));

  if (
    orderedIds.length !== rows.length ||
    new Set(orderedIds).size !== orderedIds.length ||
    !orderedIds.every((id) => known.has(id))
  ) {
    return false;
  }

  const statements = sourcePositionSql(
    { projectId, userId },
    orderedIds,
    new Map(rows.map(({ id, position }) => [id, position])),
  );

  if (statements.length > 0) {
    await prisma.$transaction(statements.map((sql) => prisma.$executeRaw(sql)));
  }

  return true;
}

/**
 * Why this source cannot have a card generated, or null when it can.
 *
 * Mirrors `getSummarySourceBlocker` next door: the reason is computed once and
 * shown on the disabled button, rather than being discovered by pressing it.
 * §5 wants the scanned case surfaced **at add time**, and this is what the row
 * renders it from.
 */
export function getSourceCardBlocker(source: {
  title: string;
  documentId: string | null;
  access: ResearchSourceAccess;
  document: { extractionStatus: DocumentExtractionStatus } | null;
}): string | null {
  if (!source.documentId || !source.document) {
    return "This source has no PDF behind it, so there is nothing to read. Add the file, or write your own notes against it.";
  }

  const status = source.document.extractionStatus;

  if (status === DocumentExtractionStatus.PENDING) {
    return "This PDF is still being read. Try again in a moment.";
  }

  if (
    status === DocumentExtractionStatus.INSUFFICIENT ||
    status === DocumentExtractionStatus.FAILED
  ) {
    // The shared message, so a scanned PDF reads the same here as it does in
    // chat. Nothing has been attempted for this source, and R2-9 is where a direct Gemini read becomes an explicit,
    // cost-stated choice.
    return buildScannedPdfMessage(source.title);
  }

  return null;
}

/** `changed`: another tab or a reading wrote the card first, so nothing was saved. */
export type CardWrite = "saved" | "changed" | "missing";

/**
 * Writes a card only while it is still the one the caller read.
 *
 * The comparison is part of the write, so of two at the same moment the
 * database lets one through and the other finds nothing to update.
 */
async function writeCard(
  userId: string,
  sourceId: string,
  read: CardTimes,
  data: Prisma.ResearchSourceUpdateManyMutationInput,
): Promise<CardWrite> {
  const { count } = await prisma.researchSource.updateMany({
    where: {
      id: sourceId,
      userId,
      cardGeneratedAt: read.cardGeneratedAt,
      cardEditedAt: read.cardEditedAt,
    },
    data,
  });

  if (count > 0) {
    return "saved";
  }

  // Not `readOwnedSource`, which may answer from before the write.
  return (await prisma.researchSource.count({ where: { id: sourceId, userId } })) > 0 ? "changed" : "missing";
}

/**
 * Cache the card, with the provenance the UI needs to describe it.
 *
 * `cardEditedAt` is cleared: a fresh generation is not a hand-edit, and the
 * "corrected by the student" marker must not survive the text it described —
 * the same contract `Summary.editedAt` has, and `questionEditedAt` after it.
 */
export async function saveSourceCard(
  userId: string,
  sourceId: string,
  card: {
    value: unknown;
    provider: AiProvider;
    model: string;
    degradedGrounding: boolean;
    /** Part of the paper was left out to fit the provider. */
    partialRead: boolean;
  },
  read: CardTimes,
): Promise<CardWrite> {
  return writeCard(userId, sourceId, read, {
    // Stamped with the rules it was built under (#99), so a card from an
    // older prompt can say it may carry filler.
    sourceCard: {
      ...(card.value as Record<string, unknown>),
      rulesVersion: CARD_RULES_VERSION,
    } as Prisma.InputJsonValue,
    cardProvider: card.provider,
    cardModel: card.model,
    cardDegradedGrounding: card.degradedGrounding,
    // Recomputed on every generation, so regenerating a partial card on a
    // provider that takes the whole paper clears it.
    cardPartialRead: card.partialRead,
    cardGeneratedAt: new Date(),
    cardEditedAt: null,
  });
}

function needsCardWhere(userId: string, projectId: string) {
  return {
    projectId,
    userId,
    sourceCard: { equals: Prisma.DbNull },
    document: { extractionStatus: DocumentExtractionStatus.READY },
  } satisfies Prisma.ResearchSourceWhereInput;
}

/**
 * Sources that could have a card and do not.
 *
 * "Could" is the important half: a scanned PDF is excluded here, so the batch
 * count the student is shown is what will actually run rather than what will
 * be attempted and refused. `READY` is the only extraction status the cheap
 * path can work from.
 */
export async function listSourcesNeedingCards(
  userId: string,
  projectId: string,
) {
  return prisma.researchSource.findMany({
    where: needsCardWhere(userId, projectId),
    orderBy: { position: "asc" },
    select: {
      id: true,
      title: true,
      cardGeneratedAt: true,
      cardEditedAt: true,
      document: { select: { extractedText: true, extractionStatus: true } },
    },
  });
}

/**
 * The same sources by id only, for counting and pricing them. A paper's text
 * is tens of thousands of characters, and nothing that only counts needs it.
 */
export async function listSourceIdsNeedingCards(userId: string, projectId: string): Promise<string[]> {
  const rows = await prisma.researchSource.findMany({
    where: needsCardWhere(userId, projectId),
    orderBy: { position: "asc" },
    select: { id: true },
  });
  return rows.map(({ id }) => id);
}

/** Whether each of these sources (the caller's own, in this project) has a card. */
export async function listOwnedSourceCardState(
  userId: string,
  projectId: string,
  sourceIds: string[],
) {
  const rows = await prisma.researchSource.findMany({
    where: { userId, projectId, id: { in: sourceIds } },
    select: { id: true, sourceCard: true },
  });

  return rows.map((row) => ({ id: row.id, hasCard: row.sourceCard !== null }));
}

/**
 * A hand-corrected card.
 *
 * `cardEditedAt` is the `Summary.editedAt` contract once more: set when a
 * person changed the text, and cleared by the next generation. It also retires
 * the degraded-grounding warning for this card, because that warning says
 * "nobody has checked what the extraction produced" and somebody now has.
 */
export async function updateSourceCard(
  userId: string,
  sourceId: string,
  card: unknown,
  read: CardTimes,
): Promise<CardWrite> {
  return writeCard(userId, sourceId, read, {
    sourceCard: card as Prisma.InputJsonValue,
    cardEditedAt: new Date(),
    cardDegradedGrounding: false,
    // `cardPartialRead` is deliberately left as it was. A student checking
    // the card against the PDF has vouched for what it says, not read the
    // parts the model never saw on its behalf.
  });
}
