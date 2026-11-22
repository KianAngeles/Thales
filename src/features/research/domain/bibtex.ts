import {
  cleanReferenceText,
  readReferenceMetadata,
  type ReferenceSource,
} from "./reference-fields";
import type { SourceAuthor } from "./source-fields";

export type BibtexSource = ReferenceSource & { id: string };

const textEscapes: Record<string, string> = {
  "\\": "\\textbackslash{}",
  "{": "\\textbraceleft{}",
  "}": "\\textbraceright{}",
  "%": "\\%",
  "#": "\\#",
  "&": "\\&",
  "_": "\\_",
  "$": "\\$",
  "^": "\\textasciicircum{}",
  "~": "\\textasciitilde{}",
  "<": "\\textless{}",
  ">": "\\textgreater{}",
  "|": "\\textbar{}",
};

function escapeText(value: string): string {
  // BibTeX still counts braces after backslashes. Emit balanced macros for
  // literal braces so even a single unmatched brace is safe to export.
  return value.replace(/\p{Cc}/gu, "").replace(/[\\{}%#&_$^~<>|]/g, (char) => textEscapes[char]);
}

function escapeLocator(value: string): string {
  // DOI and URL fields are read verbatim. Preserve existing percent escapes,
  // query strings and fragments, encoding only characters that can corrupt
  // a braced field or cannot appear literally in its locator.
  return value.replace(/\p{Cc}/gu, "").replace(/[{}\\]/g, encodeURIComponent);
}

function formatNamePart(value: string): string {
  const escaped = escapeText(value);
  // BibTeX treats top-level commas as name-part separators and "and" as the
  // author separator. Group literal uses inside an individual name.
  return /,|\band\b/i.test(value) ? "{" + escaped + "}" : escaped;
}

function formatAuthor({ family, given }: SourceAuthor): string {
  const name = cleanReferenceText(family);
  const firstNames = cleanReferenceText(given);
  if (!firstNames && (name.includes(" ") || /^others$/i.test(name))) {
    return "{" + escapeText(name) + "}";
  }
  if (!firstNames) return formatNamePart(name);
  return formatNamePart(name) + ", " + formatNamePart(firstNames);
}

function citationKey(id: string): string {
  // IDs are usually lowercase alphanumeric CUIDs. For other IDs, use a
  // disjoint, lossless encoding so punctuation and case never cause collisions.
  if (/^[a-z0-9]+$/.test(id)) return "thales-" + id;
  const encoded = id.split("").map((char) => char.charCodeAt(0).toString(16).padStart(4, "0")).join("");
  return "thales-x-" + encoded;
}

function formatEntry(source: BibtexSource): string {
  const reference = readReferenceMetadata(source);
  const type = reference.kind === "article" || reference.kind === "book"
    ? reference.kind
    : "misc";

  const title = escapeText(reference.title);
  const fields = [
    ["author", reference.authors.map(formatAuthor).join(" and ")],
    // An extra brace pair protects the stored casing in styles that change it.
    ["title", title ? "{" + title + "}" : ""],
    ["journal", type === "article" ? escapeText(reference.publication) : ""],
    ["publisher", type !== "misc" ? escapeText(reference.publisher) : ""],
    ["howpublished", type === "misc" ? escapeText(reference.publication || reference.publisher) : ""],
    ["year", reference.year],
    ["volume", escapeText(reference.volume)],
    ["number", escapeText(reference.issue)],
    ["pages", escapeText(reference.pages.replace(/–/g, "--"))],
    ["doi", escapeLocator(reference.doi)],
    ["url", escapeLocator(reference.url)],
  ];
  const body = fields.filter(([, value]) => value)
    .map(([field, value]) => "  " + field + " = {" + value + "}")
    .join(",\n");
  const header = "@" + type + "{" + citationKey(source.id) + ",";
  return [header, body, "}"].filter(Boolean).join("\n");
}

/** Export sources in the supplied order, with one stable key per stored ID. */
export function formatBibtex(sources: readonly BibtexSource[]): string {
  const seen = new Set<string>();
  const entries: string[] = [];
  for (const source of sources) {
    if (seen.has(source.id)) continue;
    seen.add(source.id);
    entries.push(formatEntry(source));
  }
  return entries.length ? entries.join("\n\n") + "\n" : "";
}
