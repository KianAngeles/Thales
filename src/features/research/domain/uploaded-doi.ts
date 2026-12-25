import { readReferenceDoi } from "@/src/features/research/domain/reference-fields";

export function readUploadedDoi(extracted: string | null | undefined) {
  const opening = (extracted ?? "").slice(0, 2400);
  const matches = [...opening.matchAll(/\b(?:doi\s*:\s*|https?:\/\/(?:dx\.)?doi\.org\/)(10\.\d{4,9}\/[^\s<>"\]]+)/gi)];
  const dois = new Set(
    matches.map((match) => readReferenceDoi(match[1].replace(/[.,;]+$/, "")).toLowerCase() || null).filter(Boolean),
  );
  // More than one printed DOI is ambiguous. A PDF can list its references
  // on the first page, so never guess which identifier describes the file.
  return dois.size === 1 ? [...dois][0] ?? null : null;
}
