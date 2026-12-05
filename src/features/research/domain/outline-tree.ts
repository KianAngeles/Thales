// Chapters and their parts, read from one flat list of section rows.
//
// A part is a ResearchSection whose parentId points at its chapter; a chapter
// has parentId null and holds no writing (docs/superpowers/specs/2026-12-04-
// research-chat-workspace-design.md §2). `order` stays one contiguous,
// project-wide sequence in which every chapter is followed directly by its
// parts — a "block" — so `@@unique([projectId, order])`, `renumberStatements`
// and every `orderBy: order` keep working unchanged.
//
// Pure: no I/O, no Prisma. The server uses `outlineBlocksAreValid` to refuse a
// reorder; the UI uses the rest to draw chapters with their parts beneath.

type Node = { id: string; parentId: string | null; order: number };

export function isChapter(section: { parentId: string | null }): boolean {
  return section.parentId === null;
}

function byOrder<S extends Node>(sections: readonly S[]): S[] {
  return [...sections].sort((a, b) => a.order - b.order);
}

/**
 * Chapters in order, each with its parts in order.
 *
 * Grouped by parentId rather than by position, so a list fetched in any order
 * still groups correctly. A part whose chapter is not in the list is left out:
 * it has nowhere to be shown, and showing it under the wrong chapter is worse.
 */
export function groupOutline<S extends Node>(
  sections: readonly S[],
): { chapter: S; parts: S[] }[] {
  const sorted = byOrder(sections);

  return sorted
    .filter(isChapter)
    .map((chapter) => ({
      chapter,
      parts: sorted.filter((section) => section.parentId === chapter.id),
    }));
}

/**
 * Whether these rows form a valid outline: orders exactly 0..n-1, a chapter
 * first, and every part inside the block of the chapter it names. A part whose
 * parent is another part fails too, because its parent is never the chapter
 * whose block it sits in.
 */
export function outlineBlocksAreValid(sections: readonly Node[]): boolean {
  let currentChapter: string | null = null;

  return byOrder(sections).every((section, index) => {
    if (section.order !== index) {
      return false;
    }

    if (isChapter(section)) {
      currentChapter = section.id;
      return true;
    }

    return section.parentId === currentChapter;
  });
}

/** Groups back into the id sequence `reorderSections` takes. */
export function flattenOutline<S extends Node>(
  groups: readonly { chapter: S; parts: readonly S[] }[],
): string[] {
  return groups.flatMap(({ chapter, parts }) => [chapter.id, ...parts.map((part) => part.id)]);
}

/**
 * The id sequence after inserting `newIds` at the end of one chapter's block,
 * for the renumber that follows an insert.
 */
export function insertIntoChapter<S extends Node>(
  sections: readonly S[],
  chapterId: string,
  newIds: readonly string[],
): string[] {
  return groupOutline(sections).flatMap(({ chapter, parts }) => [
    chapter.id,
    ...parts.map((part) => part.id),
    ...(chapter.id === chapterId ? newIds : []),
  ]);
}

/** The chapter a part belongs to, or null for a chapter or an unknown id. */
export function chapterOf<S extends Node>(sections: readonly S[], partId: string): S | null {
  const part = sections.find((section) => section.id === partId);

  if (!part || part.parentId === null) {
    return null;
  }

  return sections.find((section) => section.id === part.parentId && isChapter(section)) ?? null;
}

export const OPENING_TITLE = "Chapter opening";

/**
 * How a part is named wherever it appears outside its chapter (review,
 * appendix, export labels): "Chapter — Part", or the chapter alone for the
 * chapter's opening.
 */
export function partLabel(chapterTitle: string, partTitle: string): string {
  return partTitle === OPENING_TITLE ? chapterTitle : chapterTitle + " — " + partTitle;
}
