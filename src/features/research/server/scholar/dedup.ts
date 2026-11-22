import "server-only";

import { normalizeDoi } from "./normalize";

type CitationIdentity = {
  doi: string | null;
  title: string;
  year: number | null;
  externalSource?: string | null;
  externalId?: string | null;
};

const ignored = new Set(["a", "an", "and", "for", "in", "of", "on", "the", "to", "with"]);

function titleWords(title: string) {
  const words = title.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return words.filter((word) => !ignored.has(word));
}

export function matchScholarSource<T extends CitationIdentity>(identity: CitationIdentity, existing: readonly T[]) {
  const doi = normalizeDoi(identity.doi);
  const byDoi = doi ? existing.find((source) => normalizeDoi(source.doi) === doi) : undefined;
  if (byDoi) return { kind: "doi" as const, source: byDoi };

  const byExternalId = identity.externalSource && identity.externalId ? existing.find((source) =>
    source.externalSource === identity.externalSource && source.externalId === identity.externalId) : undefined;
  if (byExternalId) return { kind: "external" as const, source: byExternalId };

  const tokens = titleWords(identity.title);
  if (!tokens.length || identity.year === null) return null;
  const terms = new Set(tokens);
  const matched = existing.find((source) => {
    if (source.year === null || Math.abs(source.year - identity.year!) > 1) return false;
    const other = titleWords(source.title);
    if (tokens.join(" ") === other.join(" ")) return true;
    if (other.length < 4 || terms.size < 4) return false;
    const otherTerms = new Set(other);
    const shared = [...terms].filter((token) => otherTerms.has(token)).length;
    return shared / (terms.size + otherTerms.size - shared) >= 0.8;
  });
  return matched ? { kind: "similar" as const, source: matched } : null;
}
