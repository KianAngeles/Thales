import { ResearchSourceOrigin } from "@prisma/client";

// Credibility **observations**, never a trust score.
//
// research-workspace.md §2: "publication year, venue, sample size, and a
// plain-language caution for a blog, a questionable journal, or a decade-old
// source in a fast-moving field. Observations, never a trust score."
//
// The distinction is the whole design. A score would be a number a student
// could cite to their adviser as though Thales had judged the paper, and it
// would be wrong often enough to be dangerous — nothing here reads the paper,
// only the fields around it. An observation says what is on the record and
// leaves the judgement where it belongs.
//
// Every rule below is derivable from stored metadata alone. Nothing calls a
// model, and nothing here is worth a provider request.

export type CredibilityObservation = {
  /** Stable key, so the UI can order and test without matching on prose. */
  id: string;
  label: string;
  /** `note` states a fact; `caution` asks the student to look closer. */
  tone: "note" | "caution";
};

export type CredibilityInput = {
  year: number | null;
  publication: string | null;
  publisher: string | null;
  doi: string | null;
  url: string | null;
  origin: ResearchSourceOrigin;
  /** The card's method block, when one has been generated. */
  sample: string | null;
};

/**
 * How old a source may be before it is worth remarking on.
 *
 * Ten years is not a rule about quality — a 1970s paper can be the canonical
 * one — it is the point past which a student should be able to say why they
 * are citing it rather than something newer.
 */
const DATED_AFTER_YEARS = 10;

/** Hosts that are publishing platforms rather than venues. */
const SELF_PUBLISHED_HOSTS = [
  "medium.com",
  "substack.com",
  "wordpress.com",
  "blogspot.com",
  "blogger.com",
  "wix.com",
  "linkedin.com",
];

function hostOf(url: string | null): string | null {
  if (!url) {
    return null;
  }

  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return null;
  }
}

/**
 * What can honestly be said about this source from what is stored.
 *
 * Returns an empty list rather than a reassurance when nothing stands out.
 * "No concerns found" would be a judgement dressed as an absence, and this
 * has read nothing.
 */
export function readCredibility(
  input: CredibilityInput,
  now: Date = new Date(),
): CredibilityObservation[] {
  const observations: CredibilityObservation[] = [];
  const currentYear = now.getFullYear();

  if (input.year === null) {
    observations.push({
      id: "no-year",
      label: "No publication year recorded — most styles need one to cite this.",
      tone: "caution",
    });
  } else if (currentYear - input.year > DATED_AFTER_YEARS) {
    const age = currentYear - input.year;

    observations.push({
      id: "dated",
      label: `Published ${input.year}, about ${age} years ago. Fine if it is foundational; worth checking for something newer if the field moves.`,
      tone: "caution",
    });
  } else {
    observations.push({
      id: "year",
      label: `Published ${input.year}.`,
      tone: "note",
    });
  }

  const venue = (input.publication ?? "").trim() || (input.publisher ?? "").trim();

  if (venue) {
    observations.push({ id: "venue", label: `Appeared in ${venue}.`, tone: "note" });
  } else if (input.origin !== ResearchSourceOrigin.MANUAL) {
    // A manual entry is often a book or an interview, where no venue is the
    // normal state rather than a gap.
    observations.push({
      id: "no-venue",
      label: "No journal or publisher recorded, so there is nothing here about where it appeared.",
      tone: "caution",
    });
  }

  const host = hostOf(input.url);

  if (host && SELF_PUBLISHED_HOSTS.some((entry) => host.endsWith(entry))) {
    observations.push({
      id: "self-published",
      label: `Published on ${host}, which hosts anything anyone writes. It may still be worth citing — say why.`,
      tone: "caution",
    });
  }

  if (!input.doi && input.origin !== ResearchSourceOrigin.MANUAL) {
    observations.push({
      id: "no-doi",
      label: "No DOI recorded. Most peer-reviewed work has one; not having one is worth a second look.",
      tone: "caution",
    });
  }

  const sample = (input.sample ?? "").trim();

  if (sample) {
    observations.push({
      id: "sample",
      label: `Sample as reported: ${sample}.`,
      tone: "note",
    });
  }

  return observations;
}

/** Whether anything here asks the student to look closer. */
export function hasCaution(observations: CredibilityObservation[]): boolean {
  return observations.some((entry) => entry.tone === "caution");
}
