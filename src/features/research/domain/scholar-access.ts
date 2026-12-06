import type { ScholarResult } from "./scholar";

/** One wording for what a search result gives the student, shared by the Sources panel and chat cards. */
export function scholarAccessLabel(
  result: Pick<ScholarResult, "isOpenAccess" | "pdfUrl" | "pdfReuseLicense" | "abstract">,
): string {
  if (result.pdfUrl) return "Full text available";
  return result.abstract ? "Abstract only" : "Metadata only";
}
