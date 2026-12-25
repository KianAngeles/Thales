import {
  CARD_TEXT_MAX_LENGTH,
  MAX_CARD_FINDINGS,
  MAX_CARD_LIMITATIONS,
} from "@/src/features/research/domain/limits";
import type { PaperSectionKind } from "@/src/features/research/domain/paper-sections";
import { readPartKinds } from "@/src/features/research/domain/read-parts";
import { removeUncheckedPages } from "@/src/lib/ai/unchecked-pages";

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
  /**
   * The student's own page. Absent: saved before this was recorded. Null:
   * nothing typed. "": cleared, so none is shown.
   */
  typedPage?: string | null;
  /** Stable key for this finding on its card. "" on cards made before ids. */
  id: string;
  /**
   * A verbatim stretch of the paper the claim rests on. Kept only when the
   * locator found it in the stored text; "" otherwise.
   */
  quote: string;
  /** The PDF page the quote starts on, when the stored text has page markers. */
  pdfPage: number | null;
  /** The nearest heading, when the stored text has no page markers. */
  section: string | null;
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
  /** Pages in the stored text, when it has page markers. */
  pageCount: number | null;
  /** finding id -> running page number the text itself confirms. */
  printedPages: Record<string, string>;
  /**
   * Kinds of section the card was written from, in paper order, when the paper
   * was cut by section. Null: read whole, read from the start and end, or made
   * before this was recorded. Set by the server, never by the model or a client.
   */
  readParts: PaperSectionKind[] | null;
  /** Kinds left out or cut short. Null exactly when readParts is. */
  skippedParts: PaperSectionKind[] | null;
};

/**
 * The card prompt's rules, versioned, so a card built under older ones can say
 * so (#99).
 *
 * 1. The original prompt. Its cards fill fields the paper says nothing about
 *    with sentences true of any paper on the topic — which made the
 *    sub-question coverage check blind and themed one sentence of filler across
 *    nine cards as nine-paper agreement.
 * 2. Filler named and refused, and an empty findings list stated as a valid
 *    answer.
 * 3. Each finding carries a verbatim quote, located in the stored text.
 *
 * Stored in the card's own Json rather than a column: it describes the
 * reading, and a card written before this existed simply has none, which is
 * version 1.
 */
export const CARD_RULES_VERSION = 3;

/**
 * The version that brought the empty-fields rule. The filler warning is about
 * that rule alone, so a later version (quotes) must not bring it back.
 */
export const EMPTY_FIELDS_RULES_VERSION = 2;

/** The rules version a stored card was built under. Never throws. */
export function readCardRulesVersion(value: unknown): number {
  const record = asRecord(value);
  const version = record?.rulesVersion;

  return typeof version === "number" && Number.isInteger(version) && version > 0
    ? version
    : 1;
}

/**
 * Whether to offer "Re-read for page links": a stored card from before quotes
 * and locations (rules version under 3), with extracted text to read again.
 * An edited card still qualifies, since an edit keeps its stored version.
 */
export function offersPageLinkReread(
  card: unknown,
  text: { extractionReady: boolean; hasText: boolean },
): boolean {
  return (
    card !== null &&
    card !== undefined &&
    text.extractionReady &&
    text.hasText &&
    readCardRulesVersion(card) < CARD_RULES_VERSION
  );
}

/**
 * Whether a card should say it may carry filler: built under older rules, and
 * not since corrected by the student. An edit retires it on the same contract
 * as the extracted-text warning — the warning says nobody has checked, and
 * somebody now has.
 */
export function cardPredatesEmptyFields(
  value: unknown,
  editedAt: Date | null,
): boolean {
  return editedAt === null && readCardRulesVersion(value) < EMPTY_FIELDS_RULES_VERSION;
}

/**
 * The student's own page for a finding: "" when they cleared it, null when they
 * have none. On a card edited by hand before `typedPage` existed, `pageRef`
 * may be theirs, so it is kept as theirs.
 */
export function studentPage(cardEditedAt: Date | null, finding: SourceCardFinding): string | null {
  return finding.typedPage === undefined
    ? (cardEditedAt && finding.pageRef) || null
    : finding.typedPage;
}

/** The card without the bracketed pages inside its text. Findings keep their places. */
export function cardWithoutPages(card: SourceCard): SourceCard {
  const strip = (text: string) => removeUncheckedPages(text, []).trim();
  const { design, sample, instrument, setting, yearOfData } = card.method;

  return {
    ...card,
    objective: strip(card.objective),
    method: {
      design: strip(design),
      sample: strip(sample),
      instrument: strip(instrument),
      setting: strip(setting),
      yearOfData: strip(yearOfData),
    },
    findings: card.findings.map((finding) => ({ ...finding, claim: strip(finding.claim) })),
    limitations: card.limitations.map(strip).filter(Boolean),
    relevanceToQuestion: strip(card.relevanceToQuestion),
  };
}

/** The card as it is shown: as saved once edited by hand, when a page may be the student's. */
export function shownCard(card: SourceCard, cardEditedAt: Date | null): SourceCard {
  return cardEditedAt ? card : cardWithoutPages(card);
}

/**
 * A stored card's findings, each with an id. One from before ids is named by
 * its place, so every editor opened on the card names it alike. A saved card
 * always has ids, so a place is only ever given out once per card.
 */
export function findingsWithIds(card: Pick<SourceCard, "findings">): SourceCardFinding[] {
  return card.findings.map((finding, index) => (finding.id ? finding : { ...finding, id: `old-${index}` }));
}

/** When a card was last read by an AI and last edited by hand. Every write to a card changes one of them. */
export type CardTimes = { cardGeneratedAt: Date | null; cardEditedAt: Date | null };

/** Names the card a page was showing, so a save can tell that it has changed since. */
export function cardVersion({ cardGeneratedAt, cardEditedAt }: CardTimes): string {
  return `${cardGeneratedAt?.getTime() ?? "none"}-${cardEditedAt?.getTime() ?? "none"}`;
}

export type EditedCard = Omit<SourceCard, "findings"> & {
  /** `openedPage`: the student's page when the editor opened. Never stored. */
  findings: (SourceCardFinding & { openedPage?: string })[];
};

/** The card an editor sent, read as safely as a stored one. */
export function readEditedCard(value: unknown): EditedCard | null {
  const card = readSourceCard(value);
  const sent = asRecord(value)?.findings;

  if (!card || !Array.isArray(sent)) {
    return card;
  }

  // The reader drops findings with no claim, so drop the same ones here.
  const opened = sent
    .map(asRecord)
    .filter((entry) => readText(entry?.claim))
    .map((entry) => readText(entry?.openedPage));

  return {
    ...card,
    findings: card.findings.map((finding, index) => ({ ...finding, openedPage: opened[index] })),
  };
}

/**
 * A student's edited card laid over the stored one.
 *
 * Locations are the locator's, never the client's: `id`, `quote`, `pdfPage`
 * and `section` come only from the stored finding with the same id, and
 * `pageCount` and `printedPages` only from the stored card. A finding with no
 * known id (new, or an id used twice) gets a fresh id and no location. The
 * stored rules version is kept: an edit does not add quotes.
 *
 * `pageRef` is the stored one too. The editor always sends `typedPage`: null for
 * a page field left alone, which keeps the stored page. No key at all means an
 * editor opened before `typedPage` existed, whose page field is `pageRef`.
 * `editedAt` is when the stored card was last edited by hand.
 */
export function mergeEditedCard(
  stored: unknown,
  edited: EditedCard,
  editedAt: Date | null,
  newId: () => string = () => crypto.randomUUID(),
): SourceCard & { rulesVersion: number } {
  const previous = readSourceCard(stored);
  const storedFindings = previous ? findingsWithIds(previous) : [];
  const known = new Map(storedFindings.map((f) => [f.id, f]));
  const used = new Set<SourceCardFinding>();
  const take = (found: SourceCardFinding | undefined) => {
    if (!found || used.has(found)) {
      return undefined;
    }

    used.add(found);
    return found;
  };
  const matches = edited.findings.map((finding) => take(known.get(finding.id)));

  // Only an editor from before `typedPage`, opened on a card from before ids,
  // names no finding at all. Its findings have to be guessed.
  const unnamed = edited.findings.every((finding) => !finding.id);
  const oldEditor = edited.findings.every((finding) => finding.typedPage === undefined);
  const samePageOnly = (sent: SourceCardFinding, f: SourceCardFinding) =>
    f.claim !== sent.claim && f.pageRef === sent.pageRef;
  const sameFinding: ((sent: SourceCardFinding, f: SourceCardFinding) => boolean)[] = [
    (sent, f) => f.claim === sent.claim && f.pageRef === sent.pageRef,
    // It may have changed `pageRef` itself.
    (sent, f) => f.claim === sent.claim,
    // Reworded, or new. A checked place belongs to its own claim, so it is never passed on.
    (sent, f) =>
      sent.pageRef !== "" && samePageOnly(sent, f) && !f.quote && f.pdfPage === null && !f.section,
  ];

  for (const same of unnamed && oldEditor ? sameFinding : []) {
    edited.findings.forEach((finding, index) => {
      matches[index] ??= take(storedFindings.find((f) => !used.has(f) && same(finding, f)));
    });
  }

  const pageFor = (
    sent: EditedCard["findings"][number],
    match: SourceCardFinding | undefined,
  ): Pick<SourceCardFinding, "pageRef" | "typedPage"> => {
    const pageRef = match?.pageRef ?? "";

    if (typeof sent.typedPage === "string") {
      return { pageRef, typedPage: sent.typedPage };
    }

    if (sent.typedPage === undefined && !match) {
      // Beside findings with ids, one without was added by the student. Any
      // other may be from a card since regenerated: nobody can tell whose page
      // it is, so it stays shown without being called theirs.
      return sent.pageRef && (sent.id || unnamed)
        ? { pageRef: sent.pageRef }
        : { pageRef, typedPage: sent.pageRef || null };
    }

    // Matched by a guess at its page alone, so the same goes for it.
    if (unnamed && oldEditor && match && samePageOnly(sent, match) && typeof match.typedPage !== "string") {
      return { pageRef };
    }

    if (sent.typedPage === undefined && sent.pageRef !== pageRef) {
      return { pageRef, typedPage: sent.pageRef };
    }

    return { pageRef, typedPage: (match ? studentPage(editedAt, match) : null) ?? (sent.openedPage || null) };
  };

  const findings = edited.findings.map((finding, index): SourceCardFinding => {
    const match = matches[index];

    return {
      claim: finding.claim,
      ...pageFor(finding, match),
      id: match?.id || newId(),
      quote: match?.quote ?? "",
      pdfPage: match?.pdfPage ?? null,
      section: match?.section ?? null,
    };
  });

  const printedPages: Record<string, string> = {};

  for (const finding of findings) {
    const page = previous?.printedPages[finding.id];

    if (page) {
      printedPages[finding.id] = page;
    }
  }

  return {
    ...edited,
    findings,
    pageCount: previous?.pageCount ?? null,
    printedPages,
    // Like cardPartialRead, which an edit leaves alone, so what explains it stays too.
    readParts: previous?.readParts ?? null,
    skippedParts: previous?.skippedParts ?? null,
    rulesVersion: readCardRulesVersion(stored),
  };
}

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

/** A positive whole number, else null: "4" and 2.5 are not pages. */
function readPositiveInteger(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value > 0
    ? value
    : null;
}

/** Trimmed text or null when absent, empty, or not a string. */
function readOptionalText(value: unknown): string | null {
  return readText(value) || null;
}

function readPrintedPages(value: unknown): Record<string, string> {
  const record = asRecord(value);
  const pages: Record<string, string> = {};

  if (!record) {
    return pages;
  }

  for (const [id, page] of Object.entries(record)) {
    const text = readText(page);

    if (id && text) {
      pages[id] = text;
    }
  }

  return pages;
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

    const typed = record?.typedPage;

    findings.push({
      claim,
      pageRef: readText(record?.pageRef),
      ...(typed === null || typeof typed === "string"
        ? { typedPage: typed === null ? null : readText(typed) }
        : {}),
      id: readText(record?.id),
      quote: readText(record?.quote),
      pdfPage: readPositiveInteger(record?.pdfPage),
      section: readOptionalText(record?.section),
    });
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

  const readParts = readPartKinds(record.readParts);

  return {
    objective,
    method: readMethod(record.method),
    findings,
    limitations: readLimitations(record.limitations),
    relevanceToQuestion: readText(record.relevanceToQuestion),
    pageCount: readPositiveInteger(record.pageCount),
    printedPages: readPrintedPages(record.printedPages),
    readParts,
    // Skipped parts mean nothing without what was read.
    skippedParts: readParts ? (readPartKinds(record.skippedParts) ?? []) : null,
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
