export type ScholarProvider = "openalex" | "crossref" | "semanticscholar" | "arxiv";

export type ScholarAuthor = { family: string; given: string | null };

export type ScholarResult = {
  key: string;
  provider: ScholarProvider;
  externalId: string;
  doi: string | null;
  title: string;
  authors: ScholarAuthor[];
  year: number | null;
  publication: string | null;
  type: string | null;
  abstract: string | null;
  citedByCount: number | null;
  isOpenAccess: boolean;
  pdfUrl: string | null;
  landingUrl: string | null;
};
