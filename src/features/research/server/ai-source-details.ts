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
  const eligible = await readEligible(userId, projectId, input.sourceIds);

  if (eligible.length === 0) {
    return { filled: 0, message: "These papers already have details, or could not be read." };
  }

  const estimate = perSourceEstimate();
  const total = eligible.length * estimate.credits;

  if (total > input.quotedCredits) return { filled: 0, quote: total };

  const preferredProvider = (await readPreferences(userId)).preferredProvider;
  let filled = 0;

  for (const listed of eligible) {
    try {
      // The loop can run for minutes. A source the student confirmed or filled
      // in meanwhile is skipped before it is metered, not charged and discarded.
      const source = (await readEligible(userId, projectId, [listed.id])).find((row) => row.id === listed.id);
      if (!source) continue;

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
    } catch (error) {
      // Every remaining source would be refused the same way.
      if (isUsageLimitError(error)) return { filled, message: error.message };

      console.warn(`[research.metadata] could not fill in details for ${listed.id}: ${toMessage(error)}`);
    }
  }

  return { filled };
}
