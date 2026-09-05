import {
  CARD_TEXT_MAX_LENGTH,
  MAX_CARD_FINDINGS,
  MAX_CARD_LIMITATIONS,
} from "@/src/features/research/domain/limits";

// The cached structured read of one source — the map step in
// `docs/research/architecture.md` §3, stored in `ResearchSource.sourceCard`.
//
// This is the unit the whole budget argument rests on: synthesis reads cards,
// never PDFs, so a card's size is what bounds the reduce prompt. Hence the caps
// applied here rather than trusted from the model.
//
// The reader follows `readProgressEventMetadata`'s contract — never throw,
// return the declared shape or null. It earns it twice over on this column. A
// throw would take down the Sources tab, and the row that caused it could not
// be edited from the tab that will not render; and a reader that invented a
// default would hand a synthesis a paper nobody read.
//
// Client-safe: a shape, not a secret. `ui/` renders cards and `server/` writes
// them, and one definition beats two that drift.

export type SourceCardFinding = {
  claim: string;
  /**
   * "p. 12", "§3.2". Empty when the extraction did not preserve one.
   *
   * Never invented: §5 of grounding-and-citations.md allows a finding without
   * an anchor and renders it without one, because the alternative is a
   * plausible page number that sends a student to the wrong paragraph.
   */
  pageRef: string;
};

export type SourceCardMethod = {
  design: string;
  sample: string;
  instrument: string;
  setting: string;
  /** The year the *data* was collected, which is often not the year published. */
  yearOfData: string;
};

export type SourceCard = {
  objective: string;
  method: SourceCardMethod;
  findings: SourceCardFinding[];
  limitations: string[];
  /**
   * What this paper does for *this* project's question — the field that makes
   * this a research tool rather than a summariser.
   *
   * Empty when no research question was saved. R2 depends on R1 only softly:
   * with no question the card is generated without this field rather than
   * against one the model guessed.
   */
  relevanceToQuestion: string;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || Array.isArray(value) || typeof value !== "object") {
    return null;
  }

  return value as Record<string, unknown>;
}

/** A string, capped and trimmed. Anything else is "" — never stringified. */
function readText(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }

  return value.trim().slice(0, CARD_TEXT_MAX_LENGTH);
}

function readMethod(value: unknown): SourceCardMethod {
  const record = asRecord(value);

  return {
    design: readText(record?.design),
    sample: readText(record?.sample),
    instrument: readText(record?.instrument),
    setting: readText(record?.setting),
    yearOfData: readText(record?.yearOfData),
  };
}

function readFindings(value: unknown): SourceCardFinding[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const findings: SourceCardFinding[] = [];

  for (const entry of value) {
    if (findings.length >= MAX_CARD_FINDINGS) {
      break;
    }

    const record = asRecord(entry);
    const claim = readText(record?.claim);

    // An anchor with no claim is not a finding. Dropped rather than rendered
    // as a page number pointing at nothing.
    if (!claim) {
      continue;
    }

    findings.push({ claim, pageRef: readText(record?.pageRef) });
  }

  return findings;
}

function readLimitations(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .map(readText)
    .filter((entry) => entry.length > 0)
    .slice(0, MAX_CARD_LIMITATIONS);
}

/**
 * The card on a row, or null when there is no reading to show.
 *
 * Null means "no card yet", which is what the tab switches on. A card with
 * neither an objective nor a single finding is that: everything else on a card
 * describes a reading, and rendering an empty shell would tell the student the
 * source had been processed when nothing usable came back.
 */
export function readSourceCard(value: unknown): SourceCard | null {
  const record = asRecord(value);

  if (!record) {
    return null;
  }

  const objective = readText(record.objective);
  const findings = readFindings(record.findings);

  if (!objective && findings.length === 0) {
    return null;
  }

  return {
    objective,
    method: readMethod(record.method),
    findings,
    limitations: readLimitations(record.limitations),
    relevanceToQuestion: readText(record.relevanceToQuestion),
  };
}

/**
 * What a card with nothing in it reads as — the editor's starting point.
 *
 * Built through the reader rather than written out, so it cannot drift from
 * what an actual blank card produces. The objective is seeded so the reader
 * returns a card at all; it is stripped straight back out.
 */
export const EMPTY_SOURCE_CARD: SourceCard = {
  ...(readSourceCard({ objective: "placeholder" }) as SourceCard),
  objective: "",
};
