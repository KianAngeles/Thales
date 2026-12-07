// Client-safe: one parser for the PMCID spellings OpenAlex, Unpaywall and PMC use.

/**
 * A PMCID from an OpenAlex `ids.pmcid`, a PMC or Europe PMC article link, a
 * PMC OAI identifier or a bare PMCID. Null for anything else.
 */
export function pmcidFrom(value: string | null | undefined): string | null {
  if (!value) return null;
  const text = value.trim();
  if (/^PMC\d{1,10}$/i.test(text)) return text.toUpperCase();
  const oai = /^oai:pubmedcentral\.nih\.gov:(\d{1,10})$/i.exec(text);
  if (oai) return "PMC" + oai[1];
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  const known = host === "www.ncbi.nlm.nih.gov" || host === "ncbi.nlm.nih.gov" || host === "pmc.ncbi.nlm.nih.gov" ||
    host === "europepmc.org" || host === "www.europepmc.org";
  if (!known) return null;
  const match = /\/(?:pmc\/)?articles\/(?:pmc)?(\d{1,10})\/?$/i.exec(url.pathname);
  return match ? "PMC" + match[1] : null;
}
