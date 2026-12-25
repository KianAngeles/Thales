import "server-only";

import { estimateGeneration } from "@/src/features/usage/domain/estimates";

/**
 * What one source card may use: the hold a card generation reserves. One
 * figure for the batch's quote, each card's meter, and the section card's
 * "Read it · up to N credits".
 */
export function sourceCardEstimate() {
  return estimateGeneration({ documents: [], structured: true });
}
