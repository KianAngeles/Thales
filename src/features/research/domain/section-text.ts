// A section's text, read without changing a character (R5-5, R5-8).
//
// Pure and client-safe, so the editor and critique read citations by the same
// rule: the editor renders the student's text as they wrote it, and critique
// reports on it, and neither can say a citation resolved when the other says
// it did not.
//
// Nothing here edits. The student's words are theirs: an unresolved citation is
// shown and reported as unresolved, never stripped, repaired or re-pointed.
// Segmenting a text and joining the pieces back gives the text exactly.

import { partLabel } from "@/src/features/research/domain/outline-tree";

/** A citation as a section stores it: the source's own id, stable across packs. */
export const SOURCE_MARKER_PATTERN = /\[@([A-Za-z0-9_-]+)\]/g;

/**
 * `[Sn]`, the model's selection syntax: a position in one generation's pack.
 * It is never stored in a section, so one found there resolves to nothing.
 */
export const PACK_MARKER_PATTERN = /\[\s*S(\d+)\s*\]/gi;

/** Either marker, in one pass, so segments come out in the order written. */
const ANY_MARKER_PATTERN = /\[@([A-Za-z0-9_-]+)\]|\[\s*S(\d+)\s*\]/gi;

type SectionTextSegment =
  | { kind: "text"; text: string }
  /** A `[@id]` naming one of this project's sources. */
  | { kind: "citation"; raw: string; sourceId: string }
  /**
   * A marker that names no source in this project, as written: `@id` for a
   * stable marker (hand-typed, deleted since, or another project's), `Sn` for
   * a pack-relative one, which means nothing in a section.
   */
  | { kind: "unresolved"; raw: string; marker: string };

/**
 * A section's text as runs of words and citation markers, in order.
 *
 * Every character of the input is in exactly one segment, so joining each
 * segment's `text` or `raw` gives back the text unchanged.
 */
export function segmentSectionText(
  text: string,
  projectSourceIds: ReadonlySet<string>,
): SectionTextSegment[] {
  const segments: SectionTextSegment[] = [];
  let cursor = 0;

  for (const match of text.matchAll(ANY_MARKER_PATTERN)) {
    const start = match.index ?? 0;

    if (start > cursor) {
      segments.push({ kind: "text", text: text.slice(cursor, start) });
    }

    const [raw, sourceId, digits] = match;

    if (sourceId !== undefined && projectSourceIds.has(sourceId)) {
      segments.push({ kind: "citation", raw, sourceId });
    } else {
      segments.push({
        kind: "unresolved",
        raw,
        marker: sourceId !== undefined ? `@${sourceId}` : `S${digits}`,
      });
    }

    cursor = start + raw.length;
  }

  if (cursor < text.length) {
    segments.push({ kind: "text", text: text.slice(cursor) });
  }

  return segments;
}

type SectionCitations = {
  /** Ids of this project's sources the text cites, in order of first use. */
  resolved: string[];
  /**
   * Citations that do not resolve, as written and in order of first use: `@id`
   * for a stable marker whose source this project does not have, `Sn` for a
   * pack-relative marker.
   */
  unresolved: string[];
};

/**
 * The citations in a student's own text, classified — never changed.
 *
 * Classification only, by design: the student's words are theirs, so an
 * unresolved citation is flagged for the editor and critique rather than
 * stripped or refused. A bare author-year in their own writing is not an
 * error here; §8 rule 5 governs model output, and critique reports the rest.
 */
export function classifySectionCitations(
  text: string,
  projectSourceIds: ReadonlySet<string>,
): SectionCitations {
  const resolved: string[] = [];
  const unresolved: string[] = [];
  const note = (list: string[], value: string) => {
    if (!list.includes(value)) {
      list.push(value);
    }
  };

  for (const segment of segmentSectionText(text, projectSourceIds)) {
    if (segment.kind === "citation") {
      note(resolved, segment.sourceId);
    } else if (segment.kind === "unresolved") {
      note(unresolved, segment.marker);
    }
  }

  return { resolved, unresolved };
}

/**
 * Words, as a word processor counts them: runs between whitespace that hold a
 * letter or a digit. Citation markers are not words, and a lone dash or
 * bullet is not one either.
 */
export function countSectionWords(text: string): number {
  const words = text.replace(ANY_MARKER_PATTERN, " ").split(/\s+/);

  return words.filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
}

/** Number repeated section titles in outline order for display. */
export function sectionTitleLabels(sections: readonly { id: string; title: string }[]) {
  const keys = sections.map(({ title }) => title.trim().replace(/\s+/g, " ").toLowerCase());

  return new Map(sections.map(({ id, title }, index) => {
    const key = keys[index];
    if (keys.indexOf(key) === keys.lastIndexOf(key)) return [id, title];

    const position = keys.slice(0, index + 1).filter((name) => name === key).length;
    return [id, title + " " + position];
  }));
}

/**
 * Every row's name outside the outline (piece 2a): a chapter by its title, a
 * part as "Chapter — Part" (the chapter alone for its opening), each numbered
 * when it repeats, in outline order. A part whose chapter is not in the list
 * keeps its own title. Display only: the stored titles stay as written.
 */
export function outlineTitleLabels(
  sections: readonly { id: string; title: string; parentId?: string | null }[],
) {
  const chapters = sections.filter((section) => !section.parentId);
  const chapterLabels = sectionTitleLabels(chapters);
  const partLabels = sectionTitleLabels(
    sections.flatMap((section) => {
      if (!section.parentId) return [];
      const chapter = chapterLabels.get(section.parentId);
      return [{ id: section.id, title: chapter === undefined ? section.title : partLabel(chapter, section.title) }];
    }),
  );

  return new Map(sections.map((section) => [
    section.id,
    (section.parentId ? partLabels.get(section.id) : chapterLabels.get(section.id)) ?? section.title,
  ]));
}
