/** arXiv hosting requires a redistribution licence. Its Atom feed does not supply one. */
export function mayStoreScholarPdf(url: string, license?: string | null) {
  const host = new URL(url).hostname.replace(/\.$/, "").toLowerCase();
  if (host !== "arxiv.org" && !host.endsWith(".arxiv.org")) return true;
  return /^(?:cc0(?:-1\.0)?|cc-by(?:-sa)?(?:-\d\.\d)?)(?:$)/i.test(license ?? "") ||
    /^https?:\/\/(?:www\.)?creativecommons\.org\/(?:licenses\/by(?:-sa)?|publicdomain\/zero)\/\d\.\d\/?$/i.test(license ?? "");
}
