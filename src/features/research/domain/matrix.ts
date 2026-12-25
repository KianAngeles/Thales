import { ResearchSourceAccess, ResearchSourceState } from "@prisma/client";
import {
  cardPredatesEmptyFields,
  readSourceCard,
  shownCard,
} from "@/src/features/research/domain/source-card";
import {
  formatAuthorList,
  readAuthors,
} from "@/src/features/research/domain/source-fields";

// The literature matrix: sources × method, sample, findings, limitations,
// relevance.
//
// **Zero AI calls, and that is the point.** Every column here is already
// sitting in a cached source card that a generation was spent on once. The
// grid students are told to make and never do is a `map` over rows we already
// have — so it is a pure function of stored state, it renders instantly, and
// it costs nothing to run again after every change.
//
// It is also the honest half of the Synthesis tab: everything below is derived
// from what the student uploaded and can be checked against the papers on
// their desk. The AI half sits beside it and is labelled.

export type MatrixRow = {
  sourceId: string;
  /** "Reyes and 3 others", or "" when nobody is recorded. */
  authors: string;
  year: number | null;
  title: string;
  design: string;
  sample: string;
  instrument: string;
  setting: string;
  findings: string[];
  limitations: string[];
  relevance: string;
  /** True when this source is in scope for a synthesis run. */
  qualifies: boolean;
  /** Why it is not, when it is not. Empty when it qualifies. */
  excludedReason: string;
  /**
   * Its card was built under rules that filled silent fields with filler and
   * has not been corrected since (#99).
   */
  oldCardRules?: boolean;
};

export type MatrixSource = {
  id: string;
  title: string;
  authors: unknown;
  year: number | null;
  access: ResearchSourceAccess;
  state: ResearchSourceState;
  sourceCard: unknown;
  /** When the student last corrected the card by hand. */
  cardEditedAt?: Date | null;
};

/**
 * Why a source is not in a synthesis, in the student's terms.
 *
 * Named rather than silently skipped, per §5: a source that drops out of an
 * analysis without explanation is how a literature review quietly stops
 * covering what its author thinks it covers.
 */
export function exclusionReason(source: MatrixSource): string {
  if (source.state === ResearchSourceState.EXCLUDED) {
    return "You excluded it from the review.";
  }

  if (source.access !== ResearchSourceAccess.FULL_TEXT) {
    return source.access === ResearchSourceAccess.ABSTRACT_ONLY
      ? "Only its abstract is held, so nothing has read its findings."
      : "No readable text is held for it — only the citation.";
  }

  if (source.state !== ResearchSourceState.READ) {
    return "You have not marked it read yet.";
  }

  if (!readSourceCard(source.sourceCard)) {
    return "It has no source card yet, so there is nothing to synthesise from.";
  }

  return "";
}

/**
 * Whether a source enters a synthesis prompt.
 *
 * `FULL_TEXT` + `READ` + a card, and nothing else. The tier check is the
 * grounding rule (§2 rule 1); the `READ` check is the student's own judgement
 * that they have actually looked at it; the card is what the reduce step
 * consumes instead of the PDF.
 */
export function qualifiesForSynthesis(source: MatrixSource): boolean {
  return exclusionReason(source) === "";
}

export function buildMatrixRow(source: MatrixSource): MatrixRow {
  const stored = readSourceCard(source.sourceCard);
  // Callers that never show the row may leave `cardEditedAt` out.
  const card = stored && source.cardEditedAt !== undefined ? shownCard(stored, source.cardEditedAt) : stored;
  const reason = exclusionReason(source);

  return {
    sourceId: source.id,
    authors: formatAuthorList(readAuthors(source.authors)),
    year: source.year,
    title: source.title,
    design: card?.method.design ?? "",
    sample: card?.method.sample ?? "",
    instrument: card?.method.instrument ?? "",
    setting: card?.method.setting ?? "",
    findings: card?.findings.map((finding) => finding.claim).filter(Boolean) ?? [],
    limitations: card?.limitations ?? [],
    relevance: card?.relevanceToQuestion ?? "",
    qualifies: reason === "",
    excludedReason: reason,
    oldCardRules:
      card !== null &&
      cardPredatesEmptyFields(source.sourceCard, source.cardEditedAt ?? null),
  };
}

/** The whole grid, in the order the sources are already in. */
export function buildMatrix(sources: MatrixSource[]): MatrixRow[] {
  return sources.map(buildMatrixRow);
}

const CSV_COLUMNS = [
  "Authors",
  "Year",
  "Title",
  "Design",
  "Sample",
  "Instrument",
  "Setting",
  "Findings",
  "Limitations",
  "Relevance to question",
  "In synthesis",
  "Why not",
] as const;

/**
 * One CSV cell.
 *
 * The leading apostrophe on a cell starting `= + - @` is not decoration:
 * without it a spreadsheet reads the cell as a formula, and a source title
 * beginning "=" becomes an execution vector the moment a student opens the
 * export. Quoting alone does not prevent it.
 */
function csvCell(value: string): string {
  const escaped = value.replace(/"/g, '""');
  const guarded = /^[=+\-@\t\r]/.test(escaped) ? `'${escaped}` : escaped;

  return `"${guarded}"`;
}

/**
 * The matrix as CSV, for the student who wants it in a spreadsheet or an
 * appendix. No AI call, no server round trip — the grid is already here.
 */
export function matrixToCsv(rows: MatrixRow[]): string {
  const lines = [CSV_COLUMNS.map(csvCell).join(",")];

  for (const row of rows) {
    lines.push(
      [
        row.authors,
        row.year === null ? "" : String(row.year),
        row.title,
        row.design,
        row.sample,
        row.instrument,
        row.setting,
        row.findings.join("; "),
        row.limitations.join("; "),
        row.relevance,
        row.qualifies ? "Yes" : "No",
        row.excludedReason,
      ]
        .map(csvCell)
        .join(","),
    );
  }

  // CRLF, which is what RFC 4180 says and what Excel expects.
  return lines.join("\r\n");
}
