import "server-only";

import { DocumentExtractionStatus, UsageFeature } from "@prisma/client";
import { isEligibleForAiDetails } from "@/src/features/research/domain/ai-details-eligibility";
import { estimateGeneration } from "@/src/features/usage/domain/estimates";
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
 */
export async function claimAiDetails(
  userId: string,
  projectId: string,
  sourceId: string,
  now: Date,
  listedClaim?: Date | null,
): Promise<boolean> {
  const { count } = await prisma.researchSource.updateMany({
    where: {
      id: sourceId,
      userId,
      projectId,
      metadataVerified: false,
      year: null,
      OR: [{ aiDetailsClaimedAt: null }, { aiDetailsClaimedAt: { lt: new Date(now.getTime() - AI_DETAILS_CLAIM_MS) } }],
      ...(listedClaim !== undefined ? { AND: [{ aiDetailsClaimedAt: listedClaim }] } : {}),
    },
    data: { aiDetailsClaimedAt: now },
  });
  return count === 1;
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
    await prisma.researchSource.updateMany({
      where: { id: sourceId, userId, aiDetailsClaimedAt: claimedAt },
      data: { aiDetailsClaimedAt: new Date(claimedAt.getTime() - AI_DETAILS_CLAIM_MS - 1) },
    });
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
 * both estimate and cap, so the total can never exceed the quote. Nothing
 * written is trusted; `applyExtractedMetadata` leaves the source unconfirmed.
 */
export async function fillAiDetails(input: {
  userId: string;
  timeZone: string | null | undefined;
  projectId: string;
  sourceIds: string[];
  quotedCredits: number;
}): Promise<{ filled: number; message?: string; quote?: number }> {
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
    if (total > input.quotedCredits) return { filled: 0, quote: total };

    preferredProvider = (await readPreferences(userId)).preferredProvider;
  } catch (error) {
    console.warn(`[research.metadata] could not start filling in details: ${toMessage(error)}`);
    return { filled: 0, message: "Details could not be filled in. Nothing was charged — try again in a moment." };
  }
  let filled = 0;

  for (const listed of eligible) {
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
        if (!claimed) continue;

        const metered = await runMetered(
          {
            userId,
            timeZone,
            feature: UsageFeature.RESEARCH_SOURCE_METADATA,
            estimate,
            capChargeAtHold: true,
          },
          () =>
            extractSourceMetadata(
              {
                extractedText: source.document?.extractedText ?? null,
                extractionStatus: source.document?.extractionStatus ?? DocumentExtractionStatus.FAILED,
                fileNameTitle: source.title,
                embeddedTitle: null,
              },
              preferredProvider,
            ),
        );

        if (!metered.value) continue;

        // Conditional in the write itself: false means it was confirmed after
        // the re-check above, and nothing was overwritten.
        if (!(await applyExtractedMetadata(userId, source.id, metered.value))) continue;
        // The AI step can write an abstract, which changes the access tier; the
        // tier is derived from stored state, so every writer re-derives it.
        await refreshAccessTier(userId, source.id);
        filled += 1;
      } finally {
        if (claimed !== false) await releaseAiDetailsClaim(userId, source.id, claimedAt);
      }
    } catch (error) {
      // Every remaining source would be refused the same way.
      if (isUsageLimitError(error)) return { filled, message: error.message };

      console.warn(`[research.metadata] could not fill in details for ${listed.id}: ${toMessage(error)}`);
    }
  }

  return { filled };
}
