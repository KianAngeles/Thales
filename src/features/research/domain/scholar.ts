export const scholarSearchLengths = {
  query: { min: 3, max: 300 },
  identifier: { min: 1, max: 500 },
} as const;

export type ScholarProvider = "openalex" | "crossref" | "semanticscholar" | "arxiv";

export const SCHOLAR_PROVIDER_LABELS: Record<string, string> = {
  openalex: "OpenAlex", crossref: "Crossref", semanticscholar: "Semantic Scholar", arxiv: "arXiv",
};

export type ScholarAuthor = { family: string; given: string | null };

/** One open-access PDF location, with that location's own reuse licence. */
export type ScholarPdfLink = { url: string; license: string | null; repository: boolean };

export type ScholarResult = {
  key: string;
  provider: ScholarProvider;
  externalId: string;
  doi: string | null;
  title: string;
  authors: ScholarAuthor[];
  year: number | null;
  publication: string | null;
  publisher?: string | null;
  volume?: string | null;
  issue?: string | null;
  pages?: string | null;
  type: string | null;
  abstract: string | null;
  citedByCount: number | null;
  isOpenAccess: boolean;
  pdfUrl: string | null;
  pdfReuseLicense?: string | null;
  /** Every open PDF location the provider listed, best first. */
  pdfLinks?: ScholarPdfLink[];
  /** PubMed Central id ("PMC123"), from OpenAlex ids, for Europe PMC full text. */
  pmcid?: string | null;
  landingUrl: string | null;
};
