import "server-only";

import { z } from "zod";
import type { ScholarPdfLink, ScholarResult } from "@/src/features/research/domain/scholar";
import { rankPdfLinks } from "@/src/features/research/domain/scholar-pdf";
import { env } from "@/src/lib/config/env";
import { createLogger } from "@/src/lib/logger";
import { normalizeDoi } from "./normalize";

const log = createLogger("research.scholar");

const UNPAYWALL_ORIGIN = "https://api.unpaywall.org";
const UNPAYWALL_TIMEOUT_MS = 6_000;

const unpaywallRecord = z.object({
  oa_locations: z.array(z.object({
    url_for_pdf: z.string().nullish(),
    license: z.string().nullish(),
    host_type: z.string().nullish(),
  }).passthrough()).nullish(),
});

/** Unpaywall's open PDF locations for a DOI. Any failure means no extra links, never an error. */
async function lookupUnpaywallLinks(doi: string, email: string): Promise<ScholarPdfLink[]> {
  // The DOI is a path with its slash intact (/v2/10.1234/abc); only each segment is encoded.
  const url = new URL("/v2/" + doi.split("/").map(encodeURIComponent).join("/"), UNPAYWALL_ORIGIN);
  url.searchParams.set("email", email);
  try {
    const response = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": "Thales Scholar Search (mailto:" + email + ")" },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(UNPAYWALL_TIMEOUT_MS),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      log.info(`unpaywall lookup returned ${response.status}`);
      return [];
    }
    const parsed = unpaywallRecord.safeParse(await response.json());
    if (!parsed.success) {
      log.info("unpaywall response not understood");
      return [];
    }
    return (parsed.data.oa_locations ?? []).flatMap((place) => place.url_for_pdf
      ? [{ url: place.url_for_pdf, license: place.license ?? null, repository: place.host_type === "repository" }]
      : []);
  } catch {
    log.info("unpaywall lookup failed");
    return [];
  }
}

/**
 * The PDF links to try for one paper: the search's own links (OpenAlex's best
 * location first, then its other open locations) plus Unpaywall's by DOI,
 * ranked repository-first and licence-checked per link, at most four.
 */
export async function findOpenAccessPdfLinks(result: ScholarResult) {
  const known: ScholarPdfLink[] = [
    ...(result.pdfUrl ? [{ url: result.pdfUrl, license: result.pdfReuseLicense ?? null, repository: false }] : []),
    ...(result.pdfLinks ?? []),
  ];
  const doi = normalizeDoi(result.doi);
  const email = env.scholarContactEmail;
  const extra = doi && email ? await lookupUnpaywallLinks(doi, email) : [];
  return rankPdfLinks([...known, ...extra]);
}
