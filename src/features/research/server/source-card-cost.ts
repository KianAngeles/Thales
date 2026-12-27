import "server-only";

import { estimateGeneration, type StoredPdf } from "@/src/features/usage/domain/estimates";

/**
 * What one source card may use: the hold a card generation reserves. One
 * figure for the batch's quote, each card's meter, and the section card's
 * "Read it · up to N credits".
 *
 * A card Google reads from the whole PDF costs its pages as well: pass the PDF.
 */
export function sourceCardEstimate(pdf?: StoredPdf) {
  return estimateGeneration({ documents: [], structured: true, pdf });
}
