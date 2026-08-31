import "server-only";

import { DocumentExtractionStatus } from "@prisma/client";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AiDocumentContext } from "@/src/lib/ai/grounding/fallback";
import { resolveDocumentExtraction } from "@/src/features/documents/server/grounding";

// Generating across a whole collection reuses the single-document chain
// unchanged, by folding every document into one synthetic AiDocumentContext —
// the same trick generateRemediationFlashcardsAction uses. What this module
// owns is deciding *what text* survives into that context, because a
// collection has far more of it than one document does.

// resolveFallbackGrounding wraps whatever it is given in its own section
// headers and only then truncates at 80_000, so budgeting to the full cap
// would silently lop off the last document. Leave it room.
const COLLECTION_TEXT_BUDGET = 72_000;

// Enough to overlap the network waits, low enough not to hold a dozen PDFs
// in memory at once.
const EXTRACTION_CONCURRENCY = 4;

export const collectionSourceSelect = {
  id: true,
  title: true,
  content: true,
  storageBucket: true,
  storagePath: true,
  extractedText: true,
  extractionStatus: true,
  summary: {
    select: {
      content: true,
    },
  },
} as const;

export type CollectionSourceDocument = {
  id: string;
  title: string;
  content: string;
  storageBucket: string | null;
  storagePath: string | null;
  extractedText: string | null;
  extractionStatus: DocumentExtractionStatus;
  summary: { content: string } | null;
};

export type CollectionGrounding = {
  source: AiDocumentContext;
  used: Array<{ id: string; title: string }>;
  /** Documents that yielded no readable text — scanned PDFs, empty notes. */
  skipped: Array<{ id: string; title: string }>;
};

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  run: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;

  const workers = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      for (;;) {
        const index = cursor++;

        if (index >= items.length) {
          return;
        }

        results[index] = await run(items[index]);
      }
    },
  );

  await Promise.all(workers);

  return results;
}

/**
 * Hand out a character budget across documents by water-filling: everyone
 * asking for less than an equal share gets all of it, and what they leave
 * unclaimed is redistributed to the documents that want more.
 *
 * A flat equal split would waste the budget whenever documents are uneven,
 * which they almost always are — four documents of 90k/5k/3k/2k would take
 * 18k each and throw away 10k of headroom the long one could have used.
 */
function allocateBudget(lengths: number[], budget: number): number[] {
  const allocations = new Array<number>(lengths.length).fill(0);
  let remainingBudget = budget;
  let pending = lengths.map((length, index) => ({ length, index }));

  while (pending.length > 0 && remainingBudget > 0) {
    const fairShare = Math.floor(remainingBudget / pending.length);

    if (fairShare <= 0) {
      break;
    }

    const satisfied = pending.filter((entry) => entry.length <= fairShare);

    if (satisfied.length === 0) {
      // Every remaining document wants more than its share: split what is
      // left evenly and stop.
      for (const entry of pending) {
        allocations[entry.index] = fairShare;
      }

      return allocations;
    }

    for (const entry of satisfied) {
      allocations[entry.index] = entry.length;
      remainingBudget -= entry.length;
    }

    const claimed = new Set(satisfied.map((entry) => entry.index));
    pending = pending.filter((entry) => !claimed.has(entry.index));
  }

  return allocations;
}

function buildDocumentText(
  document: CollectionSourceDocument,
  extraction: { extractionStatus: DocumentExtractionStatus; extractedText: string },
) {
  const sections: string[] = [];
  const summary = document.summary?.content.trim() ?? "";
  const notes = document.content.trim();
  const extracted =
    extraction.extractionStatus === DocumentExtractionStatus.READY
      ? extraction.extractedText.trim()
      : "";

  // Summary first because it is the densest, but the raw text still follows
  // when there is room: writing questions from a summary of a summary
  // compounds drift, and a wrong answer key is the one error a student
  // cannot catch.
  if (summary) {
    sections.push(`Saved summary:\n${summary}`);
  }

  if (notes) {
    sections.push(`Saved notes:\n${notes}`);
  }

  if (extracted) {
    sections.push(`Text extracted from this document's PDF:\n${extracted}`);
  }

  return sections.join("\n\n");
}

export async function buildCollectionGroundingContext(
  collection: { name: string },
  documents: CollectionSourceDocument[],
  supabase: SupabaseClient,
): Promise<CollectionGrounding> {
  const extractions = await mapWithConcurrency(
    documents,
    EXTRACTION_CONCURRENCY,
    (document) => resolveDocumentExtraction(document, supabase),
  );

  const candidates = documents
    .map((document, index) => ({
      document,
      text: buildDocumentText(document, extractions[index]),
    }))
    .filter((candidate) => candidate.text.length > 0);

  const skipped = documents
    .filter(
      (document) =>
        !candidates.some((candidate) => candidate.document.id === document.id),
    )
    .map((document) => ({ id: document.id, title: document.title }));

  const allocations = allocateBudget(
    candidates.map((candidate) => candidate.text.length),
    COLLECTION_TEXT_BUDGET,
  );

  const body = candidates
    .map((candidate, index) => {
      const allowance = allocations[index];
      const truncated =
        candidate.text.length > allowance
          ? `${candidate.text.slice(0, allowance)}\n[This document's text was truncated to fit the collection.]`
          : candidate.text;

      return [
        `=== Document ${index + 1} of ${candidates.length}: "${candidate.document.title}" ===`,
        truncated,
      ].join("\n");
    })
    .join("\n\n");

  const header = [
    `This is a study collection named "${collection.name}", containing ${candidates.length} documents.`,
    "Each document is delimited below by its own header line.",
    "Write questions that draw on the collection as a whole, and make at least some of them connect ideas across different documents.",
    "Never attribute a claim to a document that does not contain it.",
  ].join("\n");

  return {
    source: {
      title: collection.name,
      notes: `${header}\n\n${body}`,
      // Everything is folded into notes above, so the single-document slots
      // stay empty. PENDING makes resolveFallbackGrounding ignore
      // extractedText, leaving notes as the sole grounding.
      summary: null,
      fileName: null,
      // Honest rather than convenient: generateGeminiQuiz takes a single
      // file, so even Gemini reads extracted text here, never the PDFs. That
      // is exactly what degradedGrounding exists to say.
      hasPdfSource: documents.some((document) => Boolean(document.storagePath)),
      file: undefined,
      extractionStatus: DocumentExtractionStatus.PENDING,
      extractedText: "",
    },
    used: candidates.map((candidate) => ({
      id: candidate.document.id,
      title: candidate.document.title,
    })),
    skipped,
  };
}
