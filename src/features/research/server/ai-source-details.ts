import "server-only";

import { DocumentExtractionStatus, Prisma, UsageFeature } from "@prisma/client";
import {
  parseQuotedCredits,
  PRICE_CHANGED_MESSAGE,
} from "@/src/features/documents/domain/study-set-size";
import { isEligibleForAiDetails } from "@/src/features/research/domain/ai-details-eligibility";
import { estimateGeneration } from "@/src/features/usage/domain/estimates";
import { isOutOfTime, OUT_OF_TIME } from "@/src/lib/ai/job-deadline";
import { isUsageLimitError, runMetered } from "@/src/features/usage/server/meter";
import { extractSourceMetadata } from "@/src/features/research/server/metadata-extraction";
import { applyExtractedMetadata, refreshAccessTier } from "@/src/features/research/server/sources";
import { readPreferences } from "@/src/features/settings/server/read";
import { prisma } from "@/src/lib/db/client";
import { toMessage } from "@/src/lib/errors";

// The AI details step, run only on request and after a shown price. Uploads
// are free (upload-details.ts); this is the optional second pass for sources
// that came out with no authors, year or DOI.

/** What to say when none of the asked-about papers can be filled in. */
export function noDetailsMessage(asked: number) {
  return asked === 1
    ? "This paper already has details, or could not be read."
    : "These papers already have details, or could not be read.";
}

/** What to say when the request's time was up with papers still to read. */
function notEnoughTimeMessage(papers: number) {
  return papers === 1
    ? "There wasn't enough time for 1 paper. You weren't charged for it. You can fill it in later."
    : `There wasn't enough time for ${papers} papers. You weren't charged for them. You can fill them in later.`;
}

/** One source's share of a quote: the metadata step's existing estimate. */
function perSourceEstimate() {
  return estimateGeneration({ documents: [], structured: true });
}

/**
 * The sources the AI step may run on: the caller's, in this project, still
 * unconfirmed, with readable text and no authors, year or DOI stored.
 *
 * Confirming is the only manual write path, so a source the student edited by
 * hand is confirmed and drops out here. Read fresh every time, which is what
 * lets the fill skip a source confirmed after the quote was shown. An id that
 * is not the caller's matches nothing and is simply absent from the result.
 */
async function readEligible(userId: string, projectId: string, sourceIds: string[]) {
  if (sourceIds.length === 0) return [];

  const rows = await prisma.researchSource.findMany({
    where: {
      id: { in: sourceIds },
      userId,
      projectId,
      metadataVerified: false,
      year: null,
      document: { is: { extractionStatus: DocumentExtractionStatus.READY } },
    },
    select: {
      id: true,
      title: true,
      authors: true,
      doi: true,
      year: true,
      aiDetailsClaimedAt: true,
      document: { select: { extractedText: true, extractionStatus: true } },
    },
  });

  return rows.filter((row) =>
    isEligibleForAiDetails({
      metadataVerified: false,
      year: row.year,
      doi: row.doi,
      authors: row.authors,
      hasReadableText:
        row.document?.extractionStatus === DocumentExtractionStatus.READY &&
        Boolean(row.document?.extractedText?.trim()),
    }),
  );
}

/** How long one run's claim on a source holds. Past it, a crashed run's claim no longer blocks. */
export const AI_DETAILS_CLAIM_MS = 10 * 60 * 1000;

/**
 * Takes the one run allowed to charge for this source, in a single conditional
 * write: two tabs confirming the same quote cannot both win it.
 *
 * `listedClaim` is what the claim column held when the run first listed the
 * paper (null counts; only undefined means absent). A paper the model finds
 * nothing for is charged but stays eligible, so a slower run could reach it
 * after a faster one finished. A release writes a new value, so the slower run
 * sees a changed column and is refused. An unrelated edit does not touch this
 * column, so it never makes a run skip a paper.
 *
 * Raw SQL, like the release: Prisma's @updatedAt would move updatedAt on every
 * claim, and a saved project review hashes it, so a fill that found nothing
 * would make the review look out of date.
 */
export async function claimAiDetails(
  userId: string,
  projectId: string,
  sourceId: string,
  now: Date,
  listedClaim?: Date | null,
): Promise<boolean> {
  return (await prisma.$executeRaw(aiDetailsClaimSql(userId, projectId, sourceId, now, listedClaim))) === 1;
}

// Times go in as UTC text cast to timestamp(3), the type and zone Prisma stores
// them in, so no driver's own conversion of a Date can shift them.
const at = (date: Date | null) => Prisma.sql`${date ? date.toISOString() : null}::timestamp(3)`;

/** The claim as one statement. Pure; exported so a test can run it in Postgres. */
export function aiDetailsClaimSql(
  userId: string,
  projectId: string,
  sourceId: string,
  now: Date,
  listedClaim?: Date | null,
): Prisma.Sql {
  return Prisma.sql`
    UPDATE "ResearchSource" SET "aiDetailsClaimedAt" = ${at(now)}
    WHERE "id" = ${sourceId} AND "userId" = ${userId} AND "projectId" = ${projectId}
      AND "metadataVerified" = false AND "year" IS NULL
      AND ("aiDetailsClaimedAt" IS NULL OR "aiDetailsClaimedAt" < ${at(new Date(now.getTime() - AI_DETAILS_CLAIM_MS))})
      ${listedClaim === undefined ? Prisma.empty : Prisma.sql`AND "aiDetailsClaimedAt" IS NOT DISTINCT FROM ${at(listedClaim)}`}
  `;
}

/** The release as one statement: only this run's claim, set to an already expired time. */
export function aiDetailsReleaseSql(userId: string, sourceId: string, claimedAt: Date): Prisma.Sql {
  return Prisma.sql`
    UPDATE "ResearchSource" SET "aiDetailsClaimedAt" = ${at(new Date(claimedAt.getTime() - AI_DETAILS_CLAIM_MS - 1))}
    WHERE "id" = ${sourceId} AND "userId" = ${userId} AND "aiDetailsClaimedAt" = ${at(claimedAt)}
  `;
}

/**
 * Gives the claim back, but only if it is still this run's. It writes a time
 * that is already expired (not null), so the column changes for runs that
 * listed the paper earlier, while a retry can claim it at once. Never throws:
 * it runs from a finally, where a throw would replace a usage-limit error and
 * the loop would carry on. A claim left behind simply expires.
 */
export async function releaseAiDetailsClaim(userId: string, sourceId: string, claimedAt: Date): Promise<void> {
  try {
    await prisma.$executeRaw(aiDetailsReleaseSql(userId, sourceId, claimedAt));
  } catch (error) {
    console.warn(`[research.metadata] could not release the claim on ${sourceId}: ${toMessage(error)}`);
  }
}

export async function quoteAiDetails(userId: string, projectId: string, sourceIds: string[]) {
  const eligible = await readEligible(userId, projectId, sourceIds);
  return {
    credits: eligible.length * perSourceEstimate().credits,
    sourceIds: eligible.map((row) => row.id),
  };
}

/**
 * Fills in details for each eligible source, one at a time.
 *
 * Re-quotes first: a total above what the student agreed to returns the new
 * price and runs nothing. Each source is metered on its own with its share as
 * both estimate and cap, so the total can never exceed the quote, and one that
 * fails or can't be saved is free. They share the time of the one request they
 * run in: when it is up, the finished ones are kept and the rest is free.
 * Nothing written is trusted;
 * `applyExtractedMetadata` leaves the source unconfirmed.
 */
export async function fillAiDetails(input: {
  userId: string;
  timeZone: string | null | undefined;
  /** When the request began. */
  startedAt: number;
  projectId: string;
  sourceIds: string[];
  /** As the form posted it. */
  quotedCredits: unknown;
}): Promise<{ filled: number; skipped?: number; message?: string; quote?: number }> {
  const { userId, timeZone, projectId } = input;
  // Nothing has been charged before the loop, so a read that fails here is a
  // message to show, not an error for the page boundary.
  let eligible: Awaited<ReturnType<typeof readEligible>>;
  let preferredProvider: Awaited<ReturnType<typeof readPreferences>>["preferredProvider"];
  const estimate = perSourceEstimate();
  try {
    eligible = await readEligible(userId, projectId, input.sourceIds);

    if (eligible.length === 0) {
      return { filled: 0, message: noDetailsMessage(input.sourceIds.length) };
    }

    const total = eligible.length * estimate.credits;
    if (total > parseQuotedCredits(input.quotedCredits)) {
      return { filled: 0, message: PRICE_CHANGED_MESSAGE, quote: total };
    }

    preferredProvider = (await readPreferences(userId)).preferredProvider;
  } catch (error) {
    console.warn(`[research.metadata] could not start filling in details: ${toMessage(error)}`);
    return { filled: 0, message: "Details could not be filled in. Nothing was charged — try again in a moment." };
  }
  let filled = 0;
  let charged = 0;
  // Papers another run held: not charged, and the student is told.
  let skipped = 0;
  const done = () => (skipped > 0 ? { filled, skipped } : { filled });

  for (const [index, listed] of eligible.entries()) {
    try {
      // The loop can run for minutes. A source the student confirmed or filled
      // in meanwhile is skipped before it is metered, not charged and discarded.
      const source = (await readEligible(userId, projectId, [listed.id])).find((row) => row.id === listed.id);
      if (!source) continue;

      // Taken before metering, so a second tab confirming the same quote
      // skips this source instead of charging again. Inside the try: a claim
      // that committed but reported an error is still released. Only a claim
      // that came back false is not, because it is not this run's.
      const claimedAt = new Date();
      let claimed: boolean | undefined;
      // A source confirmed during the model call is charged on purpose: the
      // work was done, and the guarded write below keeps the student's details.
      try {
        claimed = await claimAiDetails(userId, projectId, source.id, claimedAt, listed.aiDetailsClaimedAt);
        if (!claimed) {
          skipped += 1;
          continue;
        }

        const metered = await runMetered(
          {
            userId,
            timeZone,
            startedAt: input.startedAt,
            feature: UsageFeature.RESEARCH_SOURCE_METADATA,
            estimate,
            storeChargedCredits: true,
            waiveOnFailure: true,
          },
          async () => {
            const details = await extractSourceMetadata(
              {
                extractedText: source.document?.extractedText ?? null,
                extractionStatus: source.document?.extractionStatus ?? DocumentExtractionStatus.FAILED,
                fileNameTitle: source.title,
                embeddedTitle: null,
              },
              preferredProvider,
            );

            // Finding nothing is charged too: the paper was read. Saved in
            // here, so details that can't be kept cost nothing. The write is
            // conditional: false means it was confirmed after the re-check
            // above, and nothing was overwritten.
            return details !== null && (await applyExtractedMetadata(userId, source.id, details));
          },
        );

        charged += 1;
        if (!metered.value) continue;

        // Counted before the line below, which can't undo what was saved.
        filled += 1;
        // The AI step can write an abstract, which changes the access tier; the
        // tier is derived from stored state, so every writer re-derives it.
        await refreshAccessTier(userId, source.id);
      } finally {
        if (claimed !== false) await releaseAiDetailsClaim(userId, source.id, claimedAt);
      }
    } catch (error) {
      // Every remaining source would be refused the same way.
      if (isUsageLimitError(error)) return { ...done(), message: error.message };

      if (isOutOfTime(error)) {
        return { ...done(), message: charged === 0 ? OUT_OF_TIME : notEnoughTimeMessage(eligible.length - index) };
      }

      console.warn(`[research.metadata] could not fill in details for ${listed.id}: ${toMessage(error)}`);
    }
  }

  return done();
}
