import { DocumentExtractionStatus } from "@prisma/client";
import { fitPaperEnds } from "@/src/features/research/domain/card-text";
import {
  fitCollectionNotes,
  type CollectionGroundingSource,
} from "@/src/lib/ai/grounding/collection-notes";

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
  /**
   * Words of notes and extracted text, for a context whose `notes` also hold
   * headings and summaries. `null` means they can't be counted. Left out, they
   * are counted from the fields above.
   */
  readableWords?: number | null;
  /**
   * The documents a collection's `notes` were composed from. Present only for
   * a collection, so fitting to a provider can re-share the budget across
   * every document instead of cutting the composite as one text.
   */
  collection?: CollectionGroundingSource;
};

export type FallbackGrounding =
  | { kind: "none" }
  | {
      kind: "text";
      text: string;
      degraded: boolean;
      /** Part of the document was left out to fit what one request can carry. */
      partial: boolean;
    }
  | { kind: "unavailable"; documentTitle: string };

export function truncateGrounding(text: string) {
  if (text.length <= maxGroundingChars) {
    return text;
  }

  return `${text.slice(0, maxGroundingChars)}\n\n[Document text truncated here because it exceeds the length this model can read.]`;
}

/**
 * The least grounding worth sending. A provider that cannot carry this much
 * beside the rest of its prompt is refused before the request, as too large,
 * rather than asked to work from a paragraph.
 */
export const MIN_FITTED_GROUNDING_CHARS = 2_000;

const EXTRACTION_HEADING =
  "Text extracted from the document's PDF, with headings and tables preserved:";

/**
 * The grounding cut to `maxChars`, for a provider with a hard request cap
 * (#95). Groq's free tier refuses any request over 8,000 tokens and 80 kB of
 * extraction is about 20,000, so without this the fallback that exists for
 * when Gemini is down could not succeed on any document past ~25 kB.
 *
 * The summary and notes are kept whole where they fit — short, and already
 * distilled — and the extraction takes what is left, fitted the way a source
 * card's paper is: reference list first, then the middle, with a marker the
 * model reads. Only when the summary and notes crowd the extraction out is
 * everything fitted as one.
 */
function fitSections(
  fixed: string[],
  extraction: string,
  maxChars: number,
): { text: string; partial: boolean } {
  const head = fixed.join("\n\n");
  const prefix = extraction ? `${head}\n\n${EXTRACTION_HEADING}\n` : head;
  const room = maxChars - prefix.length;

  if (extraction && room >= MIN_FITTED_GROUNDING_CHARS) {
    const fitted = fitPaperEnds(extraction, room);

    return { text: `${prefix}${fitted.text}`, partial: fitted.partialRead };
  }

  const whole = `${prefix}${extraction}`;

  if (whole.length <= maxChars) {
    return { text: whole, partial: false };
  }

  const fitted = fitPaperEnds(whole, maxChars);

  return { text: fitted.text, partial: fitted.partialRead };
}

/**
 * A collection's grounding cut to `maxChars`, with every document keeping a
 * share. `fitSections` would treat the composite as one paper: its reference
 * stripping cuts at the last "References" heading, which in a collection can
 * be the end of the second document of five.
 */
function fitCollection(
  title: string,
  collection: CollectionGroundingSource,
  maxChars: number,
): { text: string; partial: boolean } {
  const prefix = `Document title: ${title}\n\nSaved notes on the document:\n`;
  const fitted = fitCollectionNotes(collection, maxChars - prefix.length);

  if (!fitted) {
    // Not even the headers fit. The caller refuses anything this small.
    return { text: prefix.slice(0, maxChars), partial: true };
  }

  return { text: `${prefix}${fitted.notes}`, partial: fitted.truncated };
}

/**
 * @param options.maxChars The most grounding one request can carry, for a
 * provider with a hard cap. Omitted, the grounding is held only to
 * `maxGroundingChars`, as it always was.
 */
export function resolveFallbackGrounding(
  document: AiDocumentContext | undefined,
  options: { maxChars?: number | null } = {},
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

  if (options.maxChars !== undefined && options.maxChars !== null) {
    const maxChars = Math.min(options.maxChars, maxGroundingChars);
    const fitted = document.collection
      ? fitCollection(document.title, document.collection, maxChars)
      : fitSections(sections, extraction, maxChars);

    return {
      kind: "text",
      text: fitted.text,
      degraded: document.hasPdfSource,
      partial: fitted.partial,
    };
  }

  if (extraction) {
    sections.push(`${EXTRACTION_HEADING}\n${extraction}`);
  }

  const joined = sections.join("\n\n");

  return {
    kind: "text",
    text: truncateGrounding(joined),
    degraded: document.hasPdfSource,
    partial: joined.length > maxGroundingChars,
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
