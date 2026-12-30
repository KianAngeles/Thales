import "server-only";

import { AiProvider, DocumentExtractionStatus } from "@prisma/client";
import type { PreferredProvider } from "@/src/features/settings/domain/defaults";
import { geminiLimit } from "@/src/features/usage/server/gemini-limit";
import { resolveFallbackGrounding, type AiDocumentContext } from "@/src/lib/ai/grounding/fallback";
import { orderAttemptsByPreference, orderedProviders } from "@/src/lib/ai/provider-order";
import { PublicError } from "@/src/lib/errors";
import { getGroqProvider, getOpenRouterProvider } from "@/src/lib/ai/providers/index";

// Who may answer this turn. Every chain asks here, so a student who has used
// the day's Gemini requests is moved to the next provider everywhere at once.

/** Nothing readable survives without the PDF file, which only Gemini can open. */
function needsPdfFile(document: AiDocumentContext | undefined) {
  return resolveFallbackGrounding(document).kind === "unavailable";
}

/** A PDF with no text of its own. Notes or a summary may exist, but only Gemini can read it. */
function isScannedPdf(document: AiDocumentContext | undefined) {
  return needsPdfFile(document) || Boolean(
    document?.file &&
    !(document.extractionStatus === DocumentExtractionStatus.READY && document.extractedText.trim()),
  );
}

/**
 * The attempts a chain may make, in the student's order, except that Gemini
 * goes first for a PDF nobody else can read.
 *
 * Once the student's or the day's Gemini requests are used up, Gemini is left
 * out. Rejects with the usage-limit error when that leaves nobody who could do
 * the work. A scanned PDF may use the requests kept for those.
 */
export async function attemptsForTurn<T extends { provider: AiProvider }>(
  attempts: T[],
  preferred?: PreferredProvider,
  document?: AiDocumentContext,
): Promise<T[]> {
  const scannedPdf = isScannedPdf(document);
  const ordered = orderAttemptsByPreference(attempts, scannedPdf ? "GEMINI" : preferred);
  const refuse = geminiLimit(scannedPdf);

  // Neither the text nor the file: any answer would be made up from the title.
  if (needsPdfFile(document) && !document?.file && ordered.some(({ provider }) => provider === AiProvider.GEMINI)) {
    throw new PublicError("Thales couldn't open this PDF. Nothing was saved. Please try again in a moment.", "UNAVAILABLE");
  }

  const others = ordered.filter((attempt) => attempt.provider !== AiProvider.GEMINI);

  // No Gemini attempt means no Gemini key, which the chains explain themselves.
  if (!refuse || others.length === ordered.length) {
    return ordered;
  }

  return others.length === 0 || needsPdfFile(document) ? refuse() : others;
}

/** Who answers once Gemini is used up, for Settings. Null when nobody else is configured. */
export function nextProviderLabel(preferred?: PreferredProvider): string | null {
  const configured = [getGroqProvider(), getOpenRouterProvider()];

  return orderedProviders(preferred)
    .map((id) => configured.find((provider) => provider?.id === id)?.label)
    .find(Boolean) ?? null;
}

/** Set when Gemini alone could answer, so a turn can be refused before it starts. */
export function needsGemini(document?: AiDocumentContext): { scannedPdf: boolean } | null {
  return (!getGroqProvider() && !getOpenRouterProvider()) || needsPdfFile(document)
    ? { scannedPdf: isScannedPdf(document) }
    : null;
}
