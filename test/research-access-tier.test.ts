import { describe, expect, it } from "vitest";
import { DocumentExtractionStatus, ResearchSourceAccess } from "@prisma/client";
import {
  deriveAccessTier,
  mayEnterSynthesis,
  SYNTHESIS_SCOPE_WHERE,
} from "@/src/features/research/server/access-tier";

// The access tier, which decides whether a source may be fed to a synthesis
// prompt — docs/research/grounding-and-citations.md §2.
//
// This is the field the whole integrity promise rests on, so the table below
// is exhaustive rather than representative: every combination of "is there a
// document", "did its extraction produce readable text", and "is there an
// abstract" appears once. A gap here is a source claiming a tier it cannot
// support, and the student cannot catch that — the badge is what they trust.

const { METADATA_ONLY, ABSTRACT_ONLY, FULL_TEXT } = ResearchSourceAccess;
const { PENDING, READY, INSUFFICIENT, FAILED } = DocumentExtractionStatus;

type Row = {
  label: string;
  documentId: string | null;
  extractionStatus: DocumentExtractionStatus | null;
  abstract: string | null;
  expected: ResearchSourceAccess;
};

// documentId × extractionStatus × abstract. A null documentId means there is
// no extraction to have a status, which is why those rows carry null.
const table: Row[] = [
  // --- No document at all: manual entry, or an R7 discovery ---------------
  {
    label: "manual entry with nothing but metadata",
    documentId: null,
    extractionStatus: null,
    abstract: null,
    expected: METADATA_ONLY,
  },
  {
    label: "a discovered source carrying an abstract",
    documentId: null,
    extractionStatus: null,
    abstract: "We surveyed 412 teachers...",
    expected: ABSTRACT_ONLY,
  },

  // --- A document whose extraction produced readable text -----------------
  {
    label: "an uploaded PDF that extracted cleanly",
    documentId: "doc-1",
    extractionStatus: READY,
    abstract: null,
    expected: FULL_TEXT,
  },
  {
    label: "an uploaded PDF that extracted cleanly, abstract as well",
    documentId: "doc-1",
    extractionStatus: READY,
    abstract: "We surveyed 412 teachers...",
    expected: FULL_TEXT,
  },

  // --- A scanned PDF. Rule 3: INSUFFICIENT is ABSTRACT_ONLY at best -------
  {
    label: "a scanned PDF with no abstract",
    documentId: "doc-1",
    extractionStatus: INSUFFICIENT,
    abstract: null,
    expected: METADATA_ONLY,
  },
  {
    label: "a scanned PDF whose abstract was typed in by hand",
    documentId: "doc-1",
    extractionStatus: INSUFFICIENT,
    abstract: "We surveyed 412 teachers...",
    expected: ABSTRACT_ONLY,
  },

  // --- Extraction not finished, or broken ---------------------------------
  {
    label: "extraction still running",
    documentId: "doc-1",
    extractionStatus: PENDING,
    abstract: null,
    expected: METADATA_ONLY,
  },
  {
    label: "extraction still running, abstract already known",
    documentId: "doc-1",
    extractionStatus: PENDING,
    abstract: "We surveyed 412 teachers...",
    expected: ABSTRACT_ONLY,
  },
  {
    label: "extraction failed outright",
    documentId: "doc-1",
    extractionStatus: FAILED,
    abstract: null,
    expected: METADATA_ONLY,
  },
  {
    label: "extraction failed outright, abstract already known",
    documentId: "doc-1",
    extractionStatus: FAILED,
    abstract: "We surveyed 412 teachers...",
    expected: ABSTRACT_ONLY,
  },
];

describe("the access tier truth table", () => {
  for (const row of table) {
    it(`${row.label} → ${row.expected}`, () => {
      expect(
        deriveAccessTier({
          documentId: row.documentId,
          extractionStatus: row.extractionStatus,
          abstract: row.abstract,
        }),
      ).toBe(row.expected);
    });
  }

  it("covers every combination the inputs can take", () => {
    // Guards the table itself. Adding a DocumentExtractionStatus value without
    // deciding what tier it implies should fail here rather than silently
    // falling through to METADATA_ONLY in production.
    const withDocument = Object.values(DocumentExtractionStatus).length * 2;
    const withoutDocument = 2;

    expect(table).toHaveLength(withDocument + withoutDocument);
  });
});

describe("a document that goes away", () => {
  it("drops a full-text source back to metadata-only", () => {
    // Document.documentId is SetNull, not Cascade: deleting the PDF leaves the
    // citation standing because the paper was still read. What it must not
    // leave standing is the claim that Thales can still read it.
    expect(
      deriveAccessTier({
        documentId: null,
        extractionStatus: READY,
        abstract: null,
      }),
    ).toBe(METADATA_ONLY);
  });

  it("keeps an abstract-only source at abstract-only", () => {
    expect(
      deriveAccessTier({
        documentId: null,
        extractionStatus: READY,
        abstract: "We surveyed 412 teachers...",
      }),
    ).toBe(ABSTRACT_ONLY);
  });

  it("ignores a stale extraction status once the document is gone", () => {
    // The status is read off the document. With no document there is nothing
    // to read it from, so a caller passing a leftover READY must not be able
    // to talk the tier back up.
    for (const extractionStatus of Object.values(DocumentExtractionStatus)) {
      expect(
        deriveAccessTier({ documentId: null, extractionStatus, abstract: null }),
      ).toBe(METADATA_ONLY);
    }
  });
});

describe("an abstract that is not really there", () => {
  it("does not count whitespace as an abstract", () => {
    expect(
      deriveAccessTier({
        documentId: null,
        extractionStatus: null,
        abstract: "   \n  ",
      }),
    ).toBe(METADATA_ONLY);
  });

  it("does not count an empty string as an abstract", () => {
    expect(
      deriveAccessTier({
        documentId: null,
        extractionStatus: null,
        abstract: "",
      }),
    ).toBe(METADATA_ONLY);
  });
});

describe("what may enter a grounded synthesis", () => {
  const withDocument = { documentId: "doc-1" };

  it("admits full text and nothing else", () => {
    // Rule 1 of §2. Themes, contradictions and any claim about what a paper
    // found are built from full text alone.
    expect(mayEnterSynthesis({ ...withDocument, access: FULL_TEXT })).toBe(true);
    expect(mayEnterSynthesis({ ...withDocument, access: ABSTRACT_ONLY })).toBe(false);
    expect(mayEnterSynthesis({ ...withDocument, access: METADATA_ONLY })).toBe(false);
  });

  it("has an answer for every tier that exists", () => {
    for (const access of Object.values(ResearchSourceAccess)) {
      expect(typeof mayEnterSynthesis({ ...withDocument, access })).toBe("boolean");
    }
  });

  it("refuses a full-text row that has lost its document", () => {
    // Unreachable while the CHECK and the downgrade trigger both hold. Both
    // are hand-written SQL a collapsed migration history would lose, and this
    // is the clause that decides whether losing them excludes a source or
    // feeds a synthesis a paper with nothing behind it.
    expect(mayEnterSynthesis({ access: FULL_TEXT, documentId: null })).toBe(false);
  });

  it("filters on the document as well as the tier", () => {
    expect(SYNTHESIS_SCOPE_WHERE.access).toBe(FULL_TEXT);
    expect(SYNTHESIS_SCOPE_WHERE.documentId).toEqual({ not: null });
  });

  it("asks the same question the predicate does", () => {
    // The two must not drift: one decides what enters the prompt, the other
    // decides what the UI says entered it.
    const admitted = {
      access: SYNTHESIS_SCOPE_WHERE.access,
      documentId: "doc-1",
    };

    expect(mayEnterSynthesis(admitted)).toBe(true);
  });
});
