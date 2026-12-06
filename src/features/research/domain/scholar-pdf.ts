/** arXiv hosting requires a redistribution licence. Its Atom feed does not supply one. */
export function mayStoreScholarPdf(url: string, license?: string | null) {
  const host = new URL(url).hostname.replace(/\.$/, "").toLowerCase();
  if (host !== "arxiv.org" && !host.endsWith(".arxiv.org")) return true;
  return /^(?:cc0(?:-1\.0)?|cc-by(?:-sa)?(?:-\d\.\d)?)(?:$)/i.test(license ?? "") ||
    /^https?:\/\/(?:www\.)?creativecommons\.org\/(?:licenses\/by(?:-sa)?|publicdomain\/zero)\/\d\.\d\/?$/i.test(license ?? "");
}

/** What attachOpenAccessPdf says when the PDF is stored but is a scan with no readable text. */
export const PDF_SAVED_WITHOUT_TEXT = "The PDF was saved, but its text could not be extracted.";

/** True when adding this result will save its PDF. A malformed link counts as no PDF. */
export function canStoreScholarPdf(result: { pdfUrl: string | null; pdfReuseLicense?: string | null }) {
  if (!result.pdfUrl) return false;
  try {
    return mayStoreScholarPdf(result.pdfUrl, result.pdfReuseLicense);
  } catch {
    return false;
  }
}
