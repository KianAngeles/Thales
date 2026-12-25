import type { ScholarPdfLink } from "./scholar";

const PLAIN_REUSABLE = /^(?:cc0(?:-1\.0)?|public-domain|pd|cc-?by(?:-\d(?:\.\d)?)?)$/;
const URL_REUSABLE = /^https?:\/\/(?:www\.)?creativecommons\.org\/(?:publicdomain\/(?:zero|mark)(?:\/\d(?:\.\d)?)?|licenses\/by(?:\/\d(?:\.\d)?)?)\/?(?:legalcode(?:\.[a-z-]+)?|deed(?:\.[a-z-]+)?)?\/?$/;

/**
 * True only for a licence that lets Thales keep a copy: CC0, public domain or
 * plain CC BY (any version), as a code or a creativecommons.org link. Share-alike,
 * non-commercial, no-derivatives, publisher-specific, unknown and missing are all false.
 */
export function isReusableLicence(licence: string | null | undefined) {
  const value = (licence ?? "").trim().toLowerCase().replace(/[\s_]+/g, "-");
  if (!value) return false;
  return PLAIN_REUSABLE.test(value) || URL_REUSABLE.test(value);
}

const CC_NAMES: Record<string, string> = { "licenses/by": "CC BY", "publicdomain/zero": "CC0", "publicdomain/mark": "Public Domain Mark" };

/**
 * The name a reusable Creative Commons link gives itself ("CC BY 4.0", "CC0 1.0"),
 * so a credit line names the licence it links. Null for any other link.
 */
export function licenceNameFromUrl(url: string) {
  if (!isReusableLicence(url)) return null;
  const match = /creativecommons\.org\/(licenses\/by|publicdomain\/zero|publicdomain\/mark)(?:\/(\d(?:\.\d)?))?/i.exec(url);
  const name = match ? CC_NAMES[match[1].toLowerCase()] : undefined;
  if (!name) return null;
  return match![2] ? name + " " + match![2] : name;
}

/** Whether a copy of this PDF may be stored: its own licence must be a reusable one, on any host. The url is kept for callers' signature; the rule no longer depends on it. */
export function mayStoreScholarPdf(_url: string, license?: string | null) {
  return isReusableLicence(license);
}

/** What attachOpenAccessPdf says when the PDF is stored but is a scan with no readable text. */
export const PDF_SAVED_WITHOUT_TEXT = "The PDF was saved, but its text could not be extracted.";

/** Most links tried for one paper. */
export const MAX_PDF_ATTEMPTS = 4;

function mayStoreLink(url: string, license?: string | null) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && !parsed.username && !parsed.password && mayStoreScholarPdf(url, license);
  } catch {
    return false;
  }
}

/** True when adding this result will try to save a PDF: some known link's own licence allows it. */
export function canStoreScholarPdf(result: {
  pdfUrl: string | null; pdfReuseLicense?: string | null; pdfLinks?: readonly ScholarPdfLink[];
}) {
  const links = [...(result.pdfUrl ? [{ url: result.pdfUrl, license: result.pdfReuseLicense ?? null, repository: false }] : []), ...(result.pdfLinks ?? [])];
  return rankPdfLinks(links).links.length > 0;
}

const repositoryHosts = ["europepmc.org", "pmc.ncbi.nlm.nih.gov", "arxiv.org", "biorxiv.org", "medrxiv.org", "zenodo.org", "osf.io", "hal.science"];
// University repositories: .edu and .ac.xx domains, and the usual repository host names.
const universityHost = /(?:\.edu|\.edu\.[a-z]{2}|\.ac\.[a-z]{2})$|^(?:repository|repositorio|repositori|eprints?|dspace|scholarworks|scholarship|digitalcommons|orbi|ir|pure|research-repository|kb|hdl|opus|edoc)\./;

/** A repository copy (Europe PMC, PMC, arXiv, a university repository) rather than a publisher site. */
export function isRepositoryPdfLink(link: ScholarPdfLink) {
  if (link.repository) return true;
  let url: URL;
  try {
    url = new URL(link.url);
  } catch {
    return false;
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (host === "www.ncbi.nlm.nih.gov") return url.pathname.startsWith("/pmc/");
  return repositoryHosts.some((name) => host === name || host.endsWith("." + name)) || universityHost.test(host);
}

/** Two licences for one URL: if both are given and either is not reusable keep the non-reusable one, else whichever is present. */
function stricterLicence(a: string | null | undefined, b: string | null | undefined) {
  if (a && b) return isReusableLicence(a) ? b : a;
  return a ?? b ?? null;
}

/**
 * The links to try, in order: unique, each allowed by its own licence,
 * repository copies first (otherwise in the order given), at most four.
 * `found` counts the unique links before the licence check, so a caller can
 * tell "no PDF anywhere" from "PDFs we may not store".
 */
export function rankPdfLinks(links: readonly ScholarPdfLink[]) {
  const unique = new Map<string, ScholarPdfLink>();
  for (const link of links) {
    if (!link.url) continue;
    const known = unique.get(link.url);
    if (!known) unique.set(link.url, { ...link });
    else unique.set(link.url, { url: link.url, license: stricterLicence(known.license, link.license), repository: known.repository || link.repository });
  }
  const allowed = [...unique.values()].filter((link) => mayStoreLink(link.url, link.license));
  const ranked = [...allowed.filter(isRepositoryPdfLink), ...allowed.filter((link) => !isRepositoryPdfLink(link))];
  return { links: ranked.slice(0, MAX_PDF_ATTEMPTS), found: unique.size };
}
