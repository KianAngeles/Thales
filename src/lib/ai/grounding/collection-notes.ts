import { allocateBudget } from "@/src/lib/ai/grounding/budget";

// The text a collection quiz is grounded on: every document, each under its own
// header, sharing one character budget.
//
// Pure, and apart from `collection-grounding.ts`, because it is built twice.
// Once at the collection's own ceiling when the grounding is assembled, and
// again at a provider's much smaller one when that provider cannot carry it
// (#95). The second pass has to keep the same shape — every document present,
// each with its share — rather than cutting the composite as if it were one
// paper, which could drop whole documents at a reference-list heading.

export type CollectionDocumentText = { title: string; text: string };

export type CollectionGroundingSource = {
  name: string;
  documents: CollectionDocumentText[];
};

/**
 * Said with the prompt's other rules, never inside the notes: the model is told
 * to ignore instructions it finds there.
 */
export const COLLECTION_RULES = [
  "- Write questions that draw on the collection as a whole, and make at least some of them connect ideas across different documents.",
  "- Never attribute a claim to a document that does not contain it.",
];

const TRUNCATION_NOTE = "\n[This document's text was truncated to fit the collection.]";

function preamble(source: CollectionGroundingSource) {
  return [
    `This is a study collection named "${source.name}", containing ${source.documents.length} documents.`,
    "Each document is delimited below by its own header line.",
  ].join("\n");
}

function heading(source: CollectionGroundingSource, index: number) {
  return `=== Document ${index + 1} of ${source.documents.length}: "${source.documents[index].title}" ===`;
}

/**
 * The collection's notes with its documents' text shared across `textBudget`
 * characters by water-filling, and whether any document was cut.
 */
export function composeCollectionNotes(
  source: CollectionGroundingSource,
  textBudget: number,
): { notes: string; truncated: boolean } {
  const allocations = allocateBudget(
    source.documents.map((document) => document.text.length),
    Math.max(0, textBudget),
  );
  let truncated = false;

  const body = source.documents
    .map((document, index) => {
      const allowance = allocations[index];
      const cut = document.text.length > allowance;

      truncated ||= cut;

      return [
        heading(source, index),
        cut ? `${document.text.slice(0, allowance)}${TRUNCATION_NOTE}` : document.text,
      ].join("\n");
    })
    .join("\n\n");

  return { notes: `${preamble(source)}\n\n${body}`, truncated };
}

/**
 * The notes cut to at most `maxChars` in total, headers included, or null when
 * the headers alone do not fit.
 */
export function fitCollectionNotes(
  source: CollectionGroundingSource,
  maxChars: number,
): { notes: string; truncated: boolean } | null {
  // Everything but the text: the preamble, every header, and a truncation note
  // on every document — the most the scaffolding can come to.
  const scaffolding =
    composeCollectionNotes(
      { ...source, documents: source.documents.map((document) => ({ ...document, text: "" })) },
      0,
    ).notes.length +
    source.documents.length * TRUNCATION_NOTE.length;
  const textBudget = maxChars - scaffolding;

  if (textBudget <= 0) {
    return null;
  }

  return composeCollectionNotes(source, textBudget);
}
