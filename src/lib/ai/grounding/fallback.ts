import { DocumentExtractionStatus } from "@prisma/client";

// Gemini reads an uploaded PDF directly; every other provider is text-only
// and answers from the extraction captured at upload. Deciding what those
// providers are allowed to claim they read is shared by chat replies and by
// generated summaries, flashcards, and quizzes.

/**
 * The ceiling `truncateGrounding` applies.
 *
 * Exported because the usage estimator has to price the text that is actually
 * sent rather than the text that was extracted: a hold computed against a
 * different number than the prompt carries is a refusal the student cannot
 * account for.
 */
export const maxGroundingChars = 80_000;

export type AiDocumentContext = {
  title: string;
  notes: string;
  summary?: string | null;
  fileName?: string | null;
  /** The document has a PDF behind it, whether or not we hold its bytes. */
  hasPdfSource: boolean;
  /** Raw PDF bytes, only ever sent to Gemini. */
  file?: { mimeType: string; dataBase64: string } | undefined;
  extractionStatus: DocumentExtractionStatus;
  extractedText: string;
};

export type FallbackGrounding =
  | { kind: "none" }
  | { kind: "text"; text: string; degraded: boolean }
  | { kind: "unavailable"; documentTitle: string };

export function truncateGrounding(text: string) {
  if (text.length <= maxGroundingChars) {
    return text;
  }

  return `${text.slice(0, maxGroundingChars)}\n\n[Document text truncated here because it exceeds the length this model can read.]`;
}

export function resolveFallbackGrounding(
  document: AiDocumentContext | undefined,
): FallbackGrounding {
  if (!document) {
    return { kind: "none" };
  }

  const extraction =
    document.extractionStatus === DocumentExtractionStatus.READY
      ? document.extractedText.trim()
      : "";
  const notes = document.notes.trim();
  const summary = document.summary?.trim() ?? "";

  if (!extraction && !notes && !summary) {
    // Nothing readable survives without the raw file. Refusing here is the
    // point: answering anyway would look grounded while being invented.
    return document.hasPdfSource
      ? { kind: "unavailable", documentTitle: document.title }
      : { kind: "none" };
  }

  const sections = [`Document title: ${document.title}`];

  if (summary) {
    sections.push(`Saved summary of the document:\n${summary}`);
  }

  if (notes) {
    sections.push(`Saved notes on the document:\n${notes}`);
  }

  if (extraction) {
    sections.push(
      `Text extracted from the document's PDF, with headings and tables preserved:\n${extraction}`,
    );
  }

  return {
    kind: "text",
    text: truncateGrounding(sections.join("\n\n")),
    degraded: document.hasPdfSource,
  };
}

// The raw provider error is deliberately kept out of this message and
// logged instead: whoever reads it needs to know what to do next, not what
// Gemini's API returned.
export function buildScannedPdfMessage(
  documentTitle: string,
  geminiWasTried: boolean,
) {
  return [
    `"${documentTitle}" appears to be scanned or image-only, so no text could be extracted from it.`,
    geminiWasTried
      ? "Gemini is the only model here that can read that PDF directly, and it is unavailable right now."
      : "Gemini is the only model here that can read that PDF directly, and it is not configured.",
    "Try again in a few minutes, or upload a text-based version of the PDF.",
  ].join(" ");
}
