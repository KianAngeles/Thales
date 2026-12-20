// What a source card says about the parts of a paper it did and did not read.
//
// When a paper is too long for a provider, the card is built from its sections
// by priority (`fitPaperText`), and the card records which kinds of section it
// read and which it skipped. Everyone who talks about that — the note on the
// card, the rule the model is given, the note in the source pack — builds its
// sentence here, so a part is never called two different things.
//
// Pure and client-safe: the card view imports it.

import type { PaperSectionKind } from "./paper-sections";


const NAMES: Record<PaperSectionKind, string> = {
  abstract: "abstract",
  introduction: "introduction",
  literature: "literature review",
  methods: "methods",
  results: "results",
  discussion: "discussion",
  limitations: "limitations",
  other: "other sections",
};

/** Every kind, once, derived from the names so the two cannot drift. */
export const PAPER_SECTION_KINDS = Object.keys(NAMES) as PaperSectionKind[];

/** Names that read as one thing, so "was skipped" rather than "were". */
const SINGULAR: readonly PaperSectionKind[] = ["abstract", "introduction", "literature", "discussion"];

export type ReadParts = {
  readParts: readonly PaperSectionKind[];
  skippedParts: readonly PaperSectionKind[] | null;
};

/** "a", "a and b", "a, b and c". */
function joinNames(names: string[]): string {
  return names.length <= 1
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * The skipped parts by name. A kind in both lists was only cut short, so what
 * was left out of it is "remaining": the card did read some of it.
 */
function skippedNames(parts: ReadParts): string[] {
  return (parts.skippedParts ?? []).map((kind) => {
    if (!parts.readParts.includes(kind)) {
      return NAMES[kind];
    }

    return kind === "other" ? "remaining sections" : `remaining ${NAMES[kind]}`;
  });
}

/** The skipped parts as one phrase: "the literature review and remaining results" minus the "the". */
export function skippedPartNames(parts: ReadParts): string {
  return joinNames(skippedNames(parts));
}

/**
 * The note on a card built from some of a paper's sections:
 * "This card was written from the abstract and results. The literature review
 * was skipped." "Some sections were shortened to fit." when nothing was skipped.
 */
export function partialReadNote(parts: ReadParts): string {
  const read = `This card was written from the ${joinNames(parts.readParts.map((kind) => NAMES[kind]))}.`;
  const skipped = parts.skippedParts ?? [];

  // Nothing skipped is not a whole read: the introduction and methods are
  // usually shortened to fit, and the note must not read as if they were not.
  if (skipped.length === 0) {
    return `${read} Some sections were shortened to fit.`;
  }

  const names = skippedNames(parts);
  const verb = skipped.length === 1 && SINGULAR.includes(skipped[0]) ? "was" : "were";

  return `${read} The ${joinNames(names)} ${verb} skipped.`;
}

/**
 * The line the chat and drafting models are given about a section-read card,
 * never longer than `maxLength` so a pack does not grow. Names what was not
 * read; with nothing skipped it says only that the paper was shortened, never
 * that results were missed. Falls back to shorter wording for a long list.
 */
export function partialReadPackNote(parts: ReadParts, maxLength: number): string {
  const skipped = skippedNames(parts);
  const candidates =
    skipped.length === 0
      ? ["Read note: the paper was shortened to fit; some detail may be missing from this card."]
      : [
          `Read note: this card did not read the paper's ${joinNames(skipped)}.`,
          `Read note: not read: ${joinNames(skipped)}.`,
          "Read note: parts of this paper were not read, so a silence here may be a gap in the read.",
        ];

  return (
    candidates.find((line) => line.length <= maxLength) ??
    "Read note: parts of this paper were not read."
  );
}

/**
 * Kinds as stored: unknown kinds and repeats dropped, order kept. Null unless
 * at least one kind is left.
 */
export function readPartKinds(value: unknown): PaperSectionKind[] | null {
  if (!Array.isArray(value)) {
    return null;
  }

  const kinds = [
    ...new Set(
      value.filter((entry): entry is PaperSectionKind =>
        PAPER_SECTION_KINDS.includes(entry as PaperSectionKind),
      ),
    ),
  ];

  return kinds.length > 0 ? kinds : null;
}
