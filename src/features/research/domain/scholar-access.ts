import type { ScholarResult } from "./scholar";
import { canStoreScholarPdf } from "./scholar-pdf";

/** Told, not read from the text: the browser never gets an abstract. */
type HasAbstract = { hasAbstract?: boolean };

/** One wording for what a search result gives the student, shared by the Sources panel and chat cards. */
export function scholarAccessLabel(
  result: Pick<ScholarResult, "isOpenAccess" | "pdfUrl" | "pdfReuseLicense"> & Pick<Partial<ScholarResult>, "pdfLinks"> & HasAbstract,
): string {
  if (result.pdfUrl || result.pdfLinks?.length) return "Full text available";
  return result.hasAbstract ? "Abstract only" : "Metadata only";
}

/** A result whose PDF adding will try to save; many publishers refuse, so it is a try. */
export const OPEN_PDF_LABEL = "Open PDF · we'll try to save it";

/** A PDF exists but its licence does not let Thales keep it: the student can add their own copy. */
export const FREE_TO_READ_LABEL = "Free to read · add the PDF yourself";

/** What an added paper says when its licence stopped Thales keeping a copy. */
export const LICENCE_NO_COPY_TEXT = "Added: abstract only. Its licence doesn't let Thales keep a copy.";

/**
 * A chat card row's label, saying what adding it will really store: chat adds
 * save a PDF only when its licence allows, and otherwise keep the abstract.
 */
export function chatCardAccessLabel(
  result: Pick<ScholarResult, "isOpenAccess" | "pdfUrl" | "pdfReuseLicense" | "pdfLinks"> & HasAbstract,
): string {
  if (canStoreScholarPdf(result)) return OPEN_PDF_LABEL;
  const label = scholarAccessLabel(result);
  return label === "Full text available" ? FREE_TO_READ_LABEL : label;
}

/** What a source in the project holds, said the way a search result is. */
export function storedAccessLabel(access: "FULL_TEXT" | "ABSTRACT_ONLY" | "METADATA_ONLY"): string {
  if (access === "FULL_TEXT") return "Full text available";
  return access === "ABSTRACT_ONLY" ? "Abstract only" : "Metadata only";
}

/**
 * An added chat card row's label: what adding actually stored. A saved PDF
 * with readable text, or Europe PMC full text, is full text; anything else
 * kept only the abstract (or only the citation), whatever the search offered.
 */
export function addedAccessLabel(result: HasAbstract, stored: { pdf?: string; noText?: boolean }): string {
  if ((stored.pdf === "saved" && !stored.noText) || stored.pdf === "text") return storedAccessLabel("FULL_TEXT");
  return storedAccessLabel(result.hasAbstract ? "ABSTRACT_ONLY" : "METADATA_ONLY");
}
