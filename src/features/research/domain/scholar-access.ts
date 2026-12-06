import type { ScholarResult } from "./scholar";
import { canStoreScholarPdf } from "./scholar-pdf";

/** One wording for what a search result gives the student, shared by the Sources panel and chat cards. */
export function scholarAccessLabel(
  result: Pick<ScholarResult, "isOpenAccess" | "pdfUrl" | "pdfReuseLicense" | "abstract">,
): string {
  if (result.pdfUrl) return "Full text available";
  return result.abstract ? "Abstract only" : "Metadata only";
}

/**
 * A chat card row's label, saying what adding it will really store: chat adds
 * save a PDF only when its licence allows, and otherwise keep the abstract.
 */
export function chatCardAccessLabel(
  result: Pick<ScholarResult, "isOpenAccess" | "pdfUrl" | "pdfReuseLicense" | "abstract">,
): string {
  if (canStoreScholarPdf(result)) return "PDF will be saved";
  const label = scholarAccessLabel(result);
  return label === "Full text available" ? `${label} · abstract only` : label;
}
