import "server-only";

import { DocumentExtractionStatus } from "@prisma/client";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AiDocumentContext } from "@/src/lib/ai/grounding/fallback";
import { resolveDocumentExtraction } from "@/src/features/documents/server/grounding";
import { mapWithConcurrency } from "@/src/lib/ai/grounding/budget";
import { composeCollectionNotes } from "@/src/lib/ai/grounding/collection-notes";
import { countReadableWords } from "@/src/features/documents/domain/study-set-size";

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
  pageCount: true,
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
  pageCount: number | null;
  summary: { content: string } | null;
};

export type CollectionGrounding = {
  source: AiDocumentContext;
  used: Array<{ id: string; title: string }>;
  /** Documents that yielded no readable text — scanned PDFs, empty notes. */
  skipped: Array<{ id: string; title: string }>;
};


type Extraction = {
  extractionStatus: DocumentExtractionStatus;
  extractedText: string;
};

/** The student's own text and the PDF's: what a document holds besides a summary. */
function documentBodies(document: CollectionSourceDocument, extraction: Extraction) {
  return {
    notes: document.content.trim(),
    extracted:
      extraction.extractionStatus === DocumentExtractionStatus.READY
        ? extraction.extractedText.trim()
        : "",
  };
}

/**
 * Words over the documents a collection reads, or null when one of them is read
 * only through its summary: a summary says nothing about how much is in it.
 */
function collectionReadableWords(
  bodies: Array<{ notes: string; extracted: string }>,
) {
  if (bodies.some(({ notes, extracted }) => !notes && !extracted)) {
    return null;
  }

  return bodies.reduce(
    (total, { notes, extracted }) =>
      total + countReadableWords(notes) + countReadableWords(extracted),
    0,
  );
}

function buildDocumentText(
  document: CollectionSourceDocument,
  extraction: Extraction,
) {
  const sections: string[] = [];
  const summary = document.summary?.content.trim() ?? "";
  const { notes, extracted } = documentBodies(document, extraction);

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
      bodies: documentBodies(document, extractions[index]),
    }))
    .filter((candidate) => candidate.text.length > 0);

  const skipped = documents
    .filter(
      (document) =>
        !candidates.some((candidate) => candidate.document.id === document.id),
    )
    .map((document) => ({ id: document.id, title: document.title }));

  const collectionSource = {
    name: collection.name,
    documents: candidates.map((candidate) => ({
      title: candidate.document.title,
      text: candidate.text,
    })),
  };

  return {
    source: {
      title: collection.name,
      notes: composeCollectionNotes(collectionSource, COLLECTION_TEXT_BUDGET)
        .notes,
      // Kept whole beside the notes, so a provider with a smaller cap can
      // re-share its own budget across every document (#95).
      collection: collectionSource,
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
      readableWords: collectionReadableWords(
        candidates.map((candidate) => candidate.bodies),
      ),
    },
    used: candidates.map((candidate) => ({
      id: candidate.document.id,
      title: candidate.document.title,
    })),
    skipped,
  };
}
