import type { ScholarResult } from "./scholar";
import { canStoreScholarPdf } from "./scholar-pdf";

/** One wording for what a search result gives the student, shared by the Sources panel and chat cards. */
export function scholarAccessLabel(
  result: Pick<ScholarResult, "isOpenAccess" | "pdfUrl" | "pdfReuseLicense" | "abstract"> & Pick<Partial<ScholarResult>, "pdfLinks">,
): string {
  if (result.pdfUrl || result.pdfLinks?.length) return "Full text available";
  return result.abstract ? "Abstract only" : "Metadata only";
}

/** A result whose PDF adding will try to save; many publishers refuse, so it is a try. */
export const OPEN_PDF_LABEL = "Open PDF · we'll try to save it";

/**
 * A chat card row's label, saying what adding it will really store: chat adds
 * save a PDF only when its licence allows, and otherwise keep the abstract.
 */
export function chatCardAccessLabel(
  result: Pick<ScholarResult, "isOpenAccess" | "pdfUrl" | "pdfReuseLicense" | "pdfLinks" | "abstract">,
): string {
  if (canStoreScholarPdf(result)) return OPEN_PDF_LABEL;
  const label = scholarAccessLabel(result);
  return label === "Full text available" ? `${label} · abstract only` : label;
}
