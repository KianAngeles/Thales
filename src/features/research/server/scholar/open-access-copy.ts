import "server-only";

import type { ScholarResult } from "@/src/features/research/domain/scholar";
import { attachEuropePmcText, attachOpenAccessPdf } from "./import-source";
import { checkEuropePmcOpenAccess } from "./europe-pmc";
import { findOpenAccessPdfLinks } from "./pdf-links";

export type OpenAccessCopy =
  | { kind: "text" }
  | { kind: "pdf"; message: string | null }
  | { kind: "failed"; message: string }
  | { kind: "none" }
  | { kind: "not-allowed" }
  | { kind: "limit" };

/**
 * Save a readable copy of one paper just added as a source, best first:
 *
 * 1. Europe PMC full text, when the paper has a PMCID (OpenAlex or Unpaywall)
 *    and Europe PMC lists it in its open access subset under a licence that
 *    allows a copy. Fetched from the official REST API.
 * 2. Otherwise, or if that text can't be had, the open-access PDF links.
 *
 * `takeSlot` takes one slot of the PDF fetch limit for the paper, asked only
 * once something can actually be fetched. Never throws for a fetch failure;
 * the source stays added either way.
 */
export async function saveOpenAccessCopy(
  userId: string, projectId: string, sourceId: string, result: ScholarResult, takeSlot: () => Promise<boolean>,
  /** True once the caller knows no slot is left: skips the Europe PMC check, which could only end in "limit". */
  limited: () => boolean = () => false,
): Promise<OpenAccessCopy> {
  const { links, found, pmcid } = await findOpenAccessPdfLinks(result);
  if (limited()) return links.length > 0 || pmcid ? { kind: "limit" } : { kind: found === 0 ? "none" : "not-allowed" };
  const europePmc = pmcid ? await checkEuropePmcOpenAccess(pmcid) : null;
  if (!europePmc && links.length === 0) return { kind: found === 0 ? "none" : "not-allowed" };
  if (!(await takeSlot())) return { kind: "limit" };

  let message = "The full text could not be obtained. You can still upload a copy.";
  if (europePmc) {
    // A database hiccup saving the text still leaves the PDF links to try.
    const text = await attachEuropePmcText(userId, projectId, sourceId, result, europePmc.pmcid, europePmc.license)
      .catch(() => ({ saved: false as const, message: "The full text could not be saved." }));
    if (text.saved) return { kind: "text" };
    message = text.message + " You can still upload a copy.";
  }
  if (links.length === 0) return { kind: "failed", message };
  const pdf = await attachOpenAccessPdf(userId, projectId, sourceId, result, links);
  return pdf.saved ? { kind: "pdf", message: pdf.message } : { kind: "failed", message: pdf.message };
}
