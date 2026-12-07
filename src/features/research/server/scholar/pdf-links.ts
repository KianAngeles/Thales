import "server-only";

import { z } from "zod";
import type { ScholarPdfLink, ScholarResult } from "@/src/features/research/domain/scholar";
import { rankPdfLinks } from "@/src/features/research/domain/scholar-pdf";
import { env } from "@/src/lib/config/env";
import { createLogger } from "@/src/lib/logger";
import { normalizeDoi } from "./normalize";
import { pmcidFrom } from "@/src/features/research/domain/pmcid";

const log = createLogger("research.scholar");

const UNPAYWALL_ORIGIN = "https://api.unpaywall.org";
const UNPAYWALL_TIMEOUT_MS = 6_000;

const unpaywallRecord = z.object({
  oa_locations: z.array(z.object({
    url_for_pdf: z.string().nullish(),
    url_for_landing_page: z.string().nullish(),
    url: z.string().nullish(),
    pmh_id: z.string().nullish(),
    license: z.string().nullish(),
    host_type: z.string().nullish(),
  }).passthrough()).nullish(),
});

type UnpaywallFind = { links: ScholarPdfLink[]; pmcid: string | null };
const NOTHING: UnpaywallFind = { links: [], pmcid: null };

/**
 * Unpaywall's open PDF locations for a DOI, and a PMCID when one of its
 * locations is a PMC copy. Any failure means nothing extra, never an error.
 */
async function lookupUnpaywall(doi: string, email: string): Promise<UnpaywallFind> {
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
      return NOTHING;
    }
    const parsed = unpaywallRecord.safeParse(await response.json());
    if (!parsed.success) {
      log.info("unpaywall response not understood");
      return NOTHING;
    }
    const places = parsed.data.oa_locations ?? [];
    const pmcid = places.flatMap((place) => [place.pmh_id, place.url_for_landing_page, place.url, place.url_for_pdf])
      .map(pmcidFrom).find((value): value is string => value !== null) ?? null;
    return {
      pmcid,
      links: places.flatMap((place) => place.url_for_pdf
        ? [{ url: place.url_for_pdf, license: place.license ?? null, repository: place.host_type === "repository" }]
        : []),
    };
  } catch {
    log.info("unpaywall lookup failed");
    return NOTHING;
  }
}

/**
 * The PDF links to try for one paper: the search's own links (OpenAlex's best
 * location first, then its other open locations) plus Unpaywall's by DOI,
 * ranked repository-first and licence-checked per link, at most four. Also the
 * paper's PMCID, from the search result or else Unpaywall, for Europe PMC.
 */
export async function findOpenAccessPdfLinks(result: ScholarResult) {
  const known: ScholarPdfLink[] = [
    ...(result.pdfUrl ? [{ url: result.pdfUrl, license: result.pdfReuseLicense ?? null, repository: false }] : []),
    ...(result.pdfLinks ?? []),
  ];
  const doi = normalizeDoi(result.doi);
  const email = env.scholarContactEmail;
  const extra = doi && email ? await lookupUnpaywall(doi, email) : NOTHING;
  return { ...rankPdfLinks([...known, ...extra.links]), pmcid: pmcidFrom(result.pmcid) ?? extra.pmcid };
}
