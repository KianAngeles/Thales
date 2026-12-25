import { describe, expect, it, vi } from "vitest";
import {
  normalizeCrossrefAbstract,
  normalizeDoi,
  normalizeScholarAuthor,
  normalizeScholarResult,
  normalizeScholarType,
  readCrossrefYear,
  reconstructOpenAlexAbstract,
} from "@/src/features/research/server/scholar/normalize";
import records from "./fixtures/research/scholar-records.json";

const { warn } = vi.hoisted(() => ({ warn: vi.fn() }));
vi.mock("@/src/lib/logger", () => ({ createLogger: () => ({ warn }) }));

describe("scholarly provider normalization", () => {
  it("normalizes recorded OpenAlex and Crossref records to the same DOI", () => {
    expect(normalizeScholarResult("openalex", records.openalex.record)).toMatchObject({
      key: "openalex:W2741809807",
      externalId: "W2741809807",
      doi: "10.7717/peerj.4375",
      year: 2018,
      type: "journal-article",
      publication: "PeerJ",
      authors: [
        { family: "Heather Piwowar", given: null },
        { family: "Jason Priem", given: null },
      ],
      isOpenAccess: true,
      pdfUrl: null,
    });
    expect(normalizeScholarResult("crossref", records.crossref.record)).toMatchObject({
      key: "crossref:10.7717/peerj.4375",
      doi: "10.7717/peerj.4375",
      year: 2018,
      type: "journal-article",
      publication: "PeerJ",
      authors: [
        { family: "Piwowar", given: "Heather" },
        { family: "Priem", given: "Jason" },
      ],
      citedByCount: 894,
      pdfUrl: null,
    });
  });

  it("keeps a Semantic Scholar documentation sample's nullable metadata and citation count", () => {
    expect(normalizeScholarResult("semanticscholar", records.semanticscholar.record)).toMatchObject({
      key: "semanticscholar:649def34f8be52c8b66281af98ae884c09aef38b",
      doi: null,
      year: 2018,
      abstract: records.semanticscholar.record.abstract,
      citedByCount: 365,
      authors: [],
      pdfUrl: null,
    });
  });

  it("normalizes the documented arXiv Atom entry after decoding", () => {
    expect(normalizeScholarResult("arxiv", records.arxiv.record)).toMatchObject({
      key: "arxiv:hep-ex/0307015",
      provider: "arxiv",
      externalId: "hep-ex/0307015",
      authors: [{ family: "H1 Collaboration", given: null }],
      publication: "arXiv",
      year: 2007,
      type: "preprint",
      isOpenAccess: true,
      landingUrl: "https://arxiv.org/abs/hep-ex/0307015",
      pdfUrl: "https://arxiv.org/pdf/hep-ex/0307015v1",
    });
    expect(normalizeScholarResult("arxiv", {
      ...records.arxiv.record,
      id: "https://arxiv.org/abs/2401.12345v2",
      links: [{ href: "https://arxiv.org/pdf/2401.12345v2.pdf", title: "pdf", rel: "related" }],
    })).toMatchObject({
      externalId: "2401.12345",
      pdfUrl: "https://arxiv.org/pdf/2401.12345v2",
    });
  });

  it("keeps OpenAlex's PMCID for Europe PMC, and leaves it out when there is none", () => {
    expect(normalizeScholarResult("openalex", {
      ...records.openalex.record, ids: { pmcid: "https://www.ncbi.nlm.nih.gov/pmc/articles/3270392" },
    })?.pmcid).toBe("PMC3270392");
    expect(normalizeScholarResult("openalex", { ...records.openalex.record, ids: { pmid: "x" } })).not.toHaveProperty("pmcid");
  });

  it("keeps every open OpenAlex PDF location, best first, with each location's own licence", () => {
    const normalized = normalizeScholarResult("openalex", {
      ...records.openalex.record,
      primary_location: { is_oa: false, pdf_url: "https://publisher.example/closed.pdf" },
      best_oa_location: { is_oa: true, pdf_url: "https://journal.example/best.pdf", license: "cc-by", source: { type: "journal" } },
      locations: [
        { is_oa: false, pdf_url: "https://publisher.example/closed.pdf" },
        { is_oa: true, pdf_url: "https://europepmc.org/pmc.pdf", license: "cc-by-nc", source: { type: "repository" } },
        { is_oa: true, pdf_url: "https://journal.example/best.pdf", license: "cc-by", source: { type: "journal" } },
        { is_oa: true, pdf_url: "http://insecure.example/x.pdf" },
        { is_oa: true, landing_page_url: "https://repo.example/landing" },
      ],
    });
    expect(normalized?.pdfUrl).toBe("https://journal.example/best.pdf");
    expect(normalized?.pdfLinks).toEqual([
      { url: "https://journal.example/best.pdf", license: "cc-by", repository: false },
      { url: "https://europepmc.org/pmc.pdf", license: "cc-by-nc", repository: true },
    ]);
  });

  it("uses only provider-identified open PDFs and rejects unsuitable links", () => {
    expect(normalizeScholarResult("openalex", {
      ...records.openalex.record,
      primary_location: { is_oa: false, pdf_url: "https://example.org/closed.pdf" },
      best_oa_location: { is_oa: true, pdf_url: "https://example.org/open.pdf" },
      abstract_inverted_index: { words: [1], Two: [0] },
    })).toMatchObject({ abstract: "Two words", pdfUrl: "https://example.org/open.pdf" });
    expect(normalizeScholarResult("crossref", {
      ...records.crossref.record, link: [{ URL: "https://example.org/mining.pdf", "content-type": "application/pdf" }],
    })?.pdfUrl).toBeNull();
    expect(normalizeScholarResult("semanticscholar", {
      ...records.semanticscholar.record,
      url: "javascript:alert(1)",
      openAccessPdf: { url: "https://user@example.org/private.pdf" },
      authors: [{ name: "María del Carmen García" }],
      publicationTypes: ["JournalArticle", "Review"],
    })).toMatchObject({
      authors: [{ family: "María del Carmen García", given: null }],
      type: "review",
      pdfUrl: null,
      landingUrl: null,
    });
    expect(normalizeScholarResult("semanticscholar", {
      ...records.semanticscholar.record,
      externalIds: { DOI: "10.1234/MIXED" },
      openAccessPdf: { url: "https://example.org/open.pdf" },
    })).toMatchObject({
      doi: "10.1234/mixed",
      isOpenAccess: true,
      pdfUrl: "https://example.org/open.pdf",
      landingUrl: "https://doi.org/10.1234/mixed",
    });
    expect(normalizeScholarResult("arxiv", {
      ...records.arxiv.record,
      links: [{ href: "https://arxiv.org/pdf/2401.12345", rel: "related", title: "pdf" }],
    })?.pdfUrl).toBeNull();
  });

  it("drops malformed rows individually and logs only the provider", () => {
    const items = [records.openalex.record, { id: "W1", title: 7 }, { id: "W2", title: "Following result" }];
    const results = items.map((item) => normalizeScholarResult("openalex", item)).filter(Boolean);
    expect(results).toHaveLength(2);
    expect(warn).toHaveBeenCalledExactlyOnceWith("dropped malformed provider record", { provider: "openalex" });
  });
});

describe("normalization helpers", () => {
  it.each([
    ["  HTTPS://DOI.ORG/10.18653%2Fv1%2FN18-3011?source=catalog  ", "10.18653/v1/n18-3011"],
    ["DOI: 10.18653/v1/N18-3011", "10.18653/v1/n18-3011"],
    ["10.1234/Many(Parts);And#Punctuation", "10.1234/many(parts);and#punctuation"],
    ["https://doi.org/10.1234/%ZZ", null],
    ["https://example.org/10.1234/item", null],
    ["not a DOI", null],
  ])("canonicalizes %s", (value, expected) => expect(normalizeDoi(value)).toBe(expected));

  it("reconstructs repeated words in position order", () => {
    expect(reconstructOpenAlexAbstract({ matter: [1], Sources: [0, 2], "too.": [3] })).toBe("Sources matter Sources too.");
  });

  it.each([
    null, {}, { starts: [1] }, { missing: [0, 2] }, { overlapping: [0], words: [0] },
    { negative: [-1] }, { invalid: ["0"] }, { huge: [2 ** 32] }, { "two words": [0] },
  ])("rejects the whole malformed abstract (%j)", (value) => {
    expect(reconstructOpenAlexAbstract(value)).toBeNull();
  });

  it("reads the first valid nested publication year without guessing from other date fields", () => {
    expect(readCrossrefYear({ "date-parts": [[2021]] })).toBe(2021);
    expect(readCrossrefYear({ "date-parts": [[null, 5, 12]] }, { "date-parts": [[2019, 12]] })).toBe(2019);
    expect(readCrossrefYear({ "date-parts": [null] }, { "date-parts": [["2019"]] })).toBeNull();
    expect(readCrossrefYear({ "date-time": "2025-05-04" })).toBeNull();
  });

  it("keeps collective and unsplit names intact and retains unfamiliar work types", () => {
    expect(normalizeScholarAuthor(" World   Health Organization ")).toEqual({ family: "World Health Organization", given: null });
    expect(normalizeScholarAuthor({ family: " Fuentes ", given: " María Isabel " })).toEqual({ family: "Fuentes", given: "María Isabel" });
    expect(normalizeScholarAuthor({ name: " " })).toBeNull();
    expect(normalizeScholarType("BookSection")).toBe("book-chapter");
    expect(normalizeScholarType("RepositoryNote")).toBe("RepositoryNote");
    expect(normalizeScholarResult("crossref", { ...records.crossref.record, type: "posted-content", subtype: "preprint" })?.type).toBe("preprint");
    expect(normalizeScholarResult("crossref", { ...records.crossref.record, type: "posted-content", subtype: "working-paper" })?.type).toBe("posted-content");
  });

  it("reduces Crossref JATS abstracts to text with paragraph boundaries", () => {
    expect(normalizeCrossrefAbstract(
      '<jats:abstract><jats:p>x<jats:sup>2</jats:sup> &amp; y &#x03B2;<!-- internal --></jats:p><jats:p specific-use="a > b">More</jats:p></jats:abstract>',
    )).toBe("x2 & y β More");
    expect(normalizeCrossrefAbstract("<!DOCTYPE example><p>&custom;</p>")).toBeNull();
    expect(normalizeCrossrefAbstract("<jats:abstract></jats:abstract>")).toBeNull();
  });
});
