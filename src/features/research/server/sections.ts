import "server-only";

import { randomInt } from "node:crypto";
import { type AiProvider, Prisma, ResearchArtifactKind, type DraftAssistMode, type ResearchTemplate } from "@prisma/client";
import { prisma } from "@/src/lib/db/client";
import { assignmentRefusal } from "@/src/features/research/domain/outline";
import {
  insertIntoChapter,
  outlineBlocksAreValid,
} from "@/src/features/research/domain/outline-tree";
import {
  LITERATURE_CHAPTER,
  OPENING_PART,
  RESULTS_CHAPTER,
  missingFindingsParts,
  missingThemeParts,
  partContext,
  splitChapterTarget,
  startingParts,
  templateShares,
} from "@/src/features/research/domain/template-parts";
import { readSubQuestions } from "@/src/features/research/domain/project-fields";
import { readThemeMap } from "@/src/features/research/domain/synthesis";
import { getArtifact } from "@/src/features/research/server/artifacts";
import { isPartFormat, readFormatOptions } from "@/src/features/research/domain/part-formats";
import { sectionWordTarget } from "@/src/features/research/domain/templates";
import { sectionColumnUpdate, sectionRenumberSql, type SectionScope } from "@/src/features/research/server/renumber";

// Reading and writing outline sections.
//
// Every query filters `userId` **directly**, never through the project
// relation. A section is reached through a project, which is exactly the nested
// case roadmap.md §12 risk 9 names: `project: { userId }` asks whether the
// *project* is the caller's rather than whether the *section* is.
//
// Nothing in this file makes an AI call. Skeleton creation, renaming,
// reordering, deleting and assigning are all free — the one metered operation
// in R4 is brief generation, which lives in `server/outline.ts`.
//
// ## Chapters and parts (piece 2a)
//
// A part is a section whose parentId points at its chapter; a chapter has
// parentId null and **holds no writing**. Every write of writing — student
// text, AI text, a source or note assignment — carries `parentId: { not: null }`
// in its owner-scoped `where`, so a chapter id updates nothing and reads as "not
// found", race-free and without a separate check. `order` stays one flat,
// contiguous sequence in which each chapter is followed by its parts
// (domain/outline-tree.ts); every insert and reorder here keeps that.

const sectionSelect = {
  id: true,
  slot: true,
  title: true,
  order: true,
  brief: true,
  wordTarget: true,
  generationCount: true,
  briefEditedAt: true,
  briefProvider: true,
  briefWasBackup: true,
  createdAt: true,
  updatedAt: true,
  projectId: true,
  parentId: true,
  format: true,
  // Ids only. The board resolves titles from the sources it already holds,
  // rather than paying for a join on every read — the same thing the project
  // page already does for note source titles.
  sources: { select: { id: true } },
} as const;

/**
 * sectionSelect without the many-to-many sources, which createManyAndReturn
 * cannot select. A new part has no sources yet.
 */
const createdSelect = {
  id: true,
  slot: true,
  title: true,
  order: true,
  brief: true,
  wordTarget: true,
  generationCount: true,
  briefEditedAt: true,
  briefProvider: true,
  briefWasBackup: true,
  createdAt: true,
  updatedAt: true,
  projectId: true,
  parentId: true,
  format: true,
} as const satisfies Omit<typeof sectionSelect, "sources">;

/** The renumber and word-target writes as lazy statements for a batched $transaction. */
function renumberWrites(scope: SectionScope, orderedIds: readonly string[], current: ReadonlyMap<string, number>) {
  return sectionRenumberSql(scope, orderedIds, current).map((sql) => prisma.$executeRaw(sql));
}

export type ResearchSectionRow = Prisma.ResearchSectionGetPayload<{
  select: typeof sectionSelect;
}>;

/** One section as the outline board consumes it: assignments flattened to ids. */
export type OutlineSection = Omit<ResearchSectionRow, "sources"> & {
  sourceIds: string[];
};

function toOutlineSection(row: ResearchSectionRow): OutlineSection {
  const { sources, ...rest } = row;

  return { ...rest, sourceIds: sources.map((source) => source.id) };
}

export async function listSections(
  userId: string,
  projectId: string,
): Promise<OutlineSection[]> {
  const rows = await prisma.researchSection.findMany({
    where: { projectId, userId },
    orderBy: { order: "asc" },
    select: sectionSelect,
  });

  return rows.map(toOutlineSection);
}

export async function getSection(
  userId: string,
  sectionId: string,
): Promise<OutlineSection | null> {
  const row = await prisma.researchSection.findFirst({
    where: { id: sectionId, userId },
    select: sectionSelect,
  });

  return row ? toOutlineSection(row) : null;
}

/**
 * Where the next section sits.
 *
 * From the current maximum rather than the row count: a deletion leaves a gap,
 * and `order` is unique per project. Two adds in the same millisecond can still
 * collide and the loser gets a P2002 the action surfaces as a retry — the same
 * trade `nextPosition` makes for sources, and for the same reason. The pooler
 * cannot hold the lock that would prevent it (architecture.md §2).
 */
async function nextOrder(userId: string, projectId: string): Promise<number> {
  const result = await prisma.researchSection.aggregate({
    where: { projectId, userId },
    _max: { order: true },
  });

  return (result._max.order ?? -1) + 1;
}

/**
 * A section id, made here rather than by Prisma when a batch has to refer to a
 * row it is still inserting (a chapter's opening points at the chapter). The
 * same shape as a cuid, so nothing that checks ids can tell the difference.
 */
export function newSectionId(): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  return "c" + Array.from({ length: 24 }, () => alphabet[randomInt(alphabet.length)]).join("");
}

export type CreateChapterInput = {
  projectId: string;
  slot: string;
  title: string;
  wordTarget: number | null;
};

/**
 * A chapter the student added by hand, with the one "Chapter opening" part it
 * starts with — chapters never hold writing themselves, so a chapter with
 * nowhere to write would be a dead end (spec, "Calls made during the builder
 * check").
 *
 * `slot` is free text by design — `ResearchSection.slot` is a String precisely
 * so a student may add a section no template ever named (data-model.md §3).
 * Both rows go in one batch, appended after everything else.
 */
export async function createChapter(
  userId: string,
  input: CreateChapterInput,
): Promise<{ chapter: OutlineSection; opening: OutlineSection } | null> {
  // Ownership of the parent, established before writing a child that points at
  // it. A create cannot be scoped by a `where`, so this is the one place the
  // check has to be its own query.
  const project = await prisma.researchProject.findFirst({
    where: { id: input.projectId, userId },
    select: { id: true },
  });

  if (!project) {
    return null;
  }

  const order = await nextOrder(userId, input.projectId);
  const chapterId = newSectionId();
  const base = { projectId: input.projectId, userId, wordTarget: input.wordTarget };

  const [chapter, opening] = await prisma.$transaction([
    prisma.researchSection.create({
      data: { ...base, id: chapterId, slot: input.slot, title: input.title, order },
      select: sectionSelect,
    }),
    prisma.researchSection.create({
      data: { ...base, id: newSectionId(), parentId: chapterId, slot: OPENING_PART.slot, title: OPENING_PART.title, order: order + 1 },
      select: sectionSelect,
    }),
  ]);

  return { chapter: toOutlineSection(chapter), opening: toOutlineSection(opening) };
}

type NewPart = { slot: string; title: string; wordTarget: number | null };

/**
 * Insert parts at the end of one chapter's block, in one batch: each new row
 * lands past the current maximum, then the whole project is renumbered into
 * the intended order. Renumbering everything is what keeps `order` contiguous
 * when the chapter is not the last one, and it repairs an outline that was
 * already holed.
 */
/**
 * With `resplit`, every part's word target in the chapter — the new ones and
 * those already there — is set from the chapter's target by
 * splitChapterTarget, in the same transaction as the insert (piece 2b).
 */
type Resplit = { template: ResearchTemplate; chapterSlot: string; chapterTarget: number | null };

async function insertParts(
  userId: string,
  chapter: { id: string; projectId: string },
  parts: NewPart[],
  resplit?: Resplit,
): Promise<OutlineSection[]> {
  if (parts.length === 0) {
    return [];
  }

  const rows = await prisma.researchSection.findMany({
    where: { projectId: chapter.projectId, userId },
    orderBy: { order: "asc" },
    select: { id: true, parentId: true, order: true, slot: true },
  });

  const newIds = parts.map(() => newSectionId());
  const intended = insertIntoChapter(rows, chapter.id, newIds);
  const firstFree = (rows.at(-1)?.order ?? -1) + 1;

  const existingParts = rows.filter((row) => row.parentId === chapter.id);
  const targets = resplit
    ? splitChapterTarget(
        resplit.chapterTarget,
        templateShares(resplit.template, resplit.chapterSlot, [
          ...existingParts.map(({ id, slot }) => ({ id, slot })),
          ...parts.map((part, index) => ({ id: newIds[index], slot: part.slot })),
        ]),
      )
    : null;
  const targetOf = (id: string, fallback: number | null) => (targets ? (targets.get(id) ?? null) : fallback);

  // A constant number of statements whatever the outline's length (follow-up
  // to PR #185): one insert, the re-split as one write, the renumber as two.
  const [created] = await prisma.$transaction([
    prisma.researchSection.createManyAndReturn({
      data: parts.map((part, index) => ({
        id: newIds[index],
        projectId: chapter.projectId,
        userId,
        parentId: chapter.id,
        slot: part.slot,
        title: part.title,
        wordTarget: targetOf(newIds[index], part.wordTarget),
        order: firstFree + index,
      })),
      select: createdSelect,
    }),
    ...(targets && existingParts.length > 0
      ? [
          prisma.$executeRaw(
            sectionColumnUpdate(
              { projectId: chapter.projectId, userId, parentId: chapter.id },
              "wordTarget",
              existingParts.map((row) => row.id),
              existingParts.map((row) => targets.get(row.id) ?? null),
            ),
          ),
        ]
      : []),
    ...renumberWrites(
      { projectId: chapter.projectId, userId },
      intended,
      new Map([
        ...rows.map((row) => [row.id, row.order] as const),
        ...newIds.map((id, index) => [id, firstFree + index] as const),
      ]),
    ),
  ]);

  // In the order they were asked for, as the callers expect.
  return newIds.flatMap((id) => {
    const row = created.find((entry) => entry.id === id);
    return row ? [{ ...row, sourceIds: [], order: intended.indexOf(id) }] : [];
  });
}

/** The chapter a part would go under: the caller's, and a chapter, or null. */
/**
 * Sets a part's format, and with Per beneficiary its groups (piece 2b).
 *
 * False — writing nothing — when the row is not the caller's, is a chapter,
 * or `format` is not one of the part's own formats. Writes `format`, and
 * `formatOptions` only when beneficiaries are sent, so switching to Paragraphs
 * and back keeps the groups the student picked. Never touches either text.
 */
export async function setPartFormat(
  userId: string,
  sectionId: string,
  input: { format: string; beneficiaries?: string[] },
): Promise<boolean> {
  const part = await prisma.researchSection.findFirst({
    where: { id: sectionId, userId, parentId: { not: null } },
    select: { id: true, slot: true },
  });

  if (!part || !isPartFormat(part.slot, input.format)) {
    return false;
  }

  const { count } = await prisma.researchSection.updateMany({
    where: { id: sectionId, userId, parentId: { not: null } },
    data: {
      format: input.format,
      ...(input.beneficiaries === undefined
        ? {}
        : { formatOptions: readFormatOptions({ beneficiaries: input.beneficiaries }) }),
    },
  });

  return count === 1;
}

/**
 * Remembers the mode a part was last generated in from the chat's section card
 * (piece 5), so the editor opens it there. Parts only, owner- and
 * project-scoped. Free: it chooses nothing on the student's behalf beyond the
 * mode they just ran.
 */
export async function setPartAssistMode(
  userId: string,
  projectId: string,
  sectionId: string,
  mode: DraftAssistMode,
): Promise<boolean> {
  const { count } = await prisma.researchSection.updateMany({
    where: { id: sectionId, userId, projectId, parentId: { not: null } },
    data: { assistMode: mode },
  });

  return count === 1;
}

async function findChapter(userId: string, chapterId: string) {
  return prisma.researchSection.findFirst({
    where: { id: chapterId, userId, parentId: null },
    select: {
      id: true,
      projectId: true,
      slot: true,
      wordTarget: true,
      project: { select: { template: true, subQuestions: true, hypotheses: true } },
    },
  });
}

/**
 * One part, appended at the end of its chapter. Null when `chapterId` is not
 * one of the caller's chapters — a part, a stranger's row, or nothing — so
 * there is never a second level of nesting.
 */
export async function createPart(
  userId: string,
  input: { chapterId: string } & NewPart,
): Promise<OutlineSection | null> {
  const chapter = await findChapter(userId, input.chapterId);

  if (!chapter) {
    return null;
  }

  const [created] = await insertParts(userId, chapter, [
    { slot: input.slot, title: input.title, wordTarget: input.wordTarget },
  ]);

  return created ?? null;
}

/** A chapter's starting parts, with word targets split from the chapter's. */
export function startingPartRows(
  template: ResearchTemplate,
  chapter: { slot: string; wordTarget: number | null },
  project: { subQuestions: unknown; hypotheses: unknown },
  themeNames: readonly string[] = [],
): NewPart[] {
  return startingParts(template, chapter.slot, partContext(project), themeNames).map((part) => ({
    slot: part.slot,
    title: part.title,
    wordTarget: sectionWordTarget(part.wordShare, chapter.wordTarget ?? 0),
  }));
}

/**
 * "Add standard parts": the chapter's starting parts whose slot it does not
 * already have, appended in template order. Free — no AI call, no meter.
 * Null when `chapterId` is not one of the caller's chapters.
 */
export async function addStandardParts(
  userId: string,
  chapterId: string,
): Promise<{ created: number } | null> {
  const chapter = await findChapter(userId, chapterId);

  if (!chapter) {
    return null;
  }

  const existing = await prisma.researchSection.findMany({
    where: { parentId: chapter.id, userId },
    select: { slot: true },
  });
  const present = new Set(existing.map((part) => part.slot));
  const missing = startingPartRows(chapter.project.template, chapter, chapter.project)
    .filter((part) => !present.has(part.slot));

  // The chapter's targets are re-split so its parts add up to it again.
  const created = await insertParts(userId, chapter, missing, resplitFor(chapter));

  return { created: created.length };
}

function resplitFor(chapter: { slot: string; wordTarget: number | null; project: { template: ResearchTemplate } }): Resplit {
  return { template: chapter.project.template, chapterSlot: chapter.slot, chapterTarget: chapter.wordTarget };
}

async function chapterParts(userId: string, chapterId: string) {
  return prisma.researchSection.findMany({
    where: { parentId: chapterId, userId },
    select: { slot: true, title: true },
  });
}

/**
 * "Refresh from Synthesis" (piece 2b): a part for each Synthesis theme the
 * literature chapter has no part for, matched by slot so a part the student
 * renamed still counts. Only adds — never deletes, renames or touches text —
 * and makes no AI call. Null when `chapterId` is not the caller's literature
 * chapter.
 */
export async function refreshThemeParts(
  userId: string,
  chapterId: string,
): Promise<{ created: number } | null> {
  const chapter = await findChapter(userId, chapterId);

  if (!chapter || chapter.slot !== LITERATURE_CHAPTER) {
    return null;
  }

  const artifact = await getArtifact(userId, chapter.projectId, ResearchArtifactKind.THEME_MAP);
  const names = artifact ? readThemeMap(artifact.content).themes.map((theme) => theme.name) : [];
  const missing = missingThemeParts(names, await chapterParts(userId, chapter.id));
  const created = await insertParts(
    userId,
    chapter,
    missing.map((part) => ({ ...part, wordTarget: null })),
    resplitFor(chapter),
  );

  return { created: created.length };
}

/**
 * "Refresh from questions" (piece 2b): a Findings part for each specific
 * question the results chapter has no part for. Same rules as
 * refreshThemeParts. Null when `chapterId` is not the caller's results chapter.
 */
export async function refreshFindingsParts(
  userId: string,
  chapterId: string,
): Promise<{ created: number } | null> {
  const chapter = await findChapter(userId, chapterId);

  if (!chapter || chapter.slot !== RESULTS_CHAPTER) {
    return null;
  }

  const questions = readSubQuestions(chapter.project.subQuestions).map((entry) => entry.question);
  const missing = missingFindingsParts(questions, await chapterParts(userId, chapter.id));
  const created = await insertParts(
    userId,
    chapter,
    missing.map((part) => ({ ...part, wordTarget: null })),
    resplitFor(chapter),
  );

  return { created: created.length };
}

export async function renameSection(
  userId: string,
  sectionId: string,
  title: string,
): Promise<boolean> {
  // `updateMany` rather than `update`: the unique-argument form takes only the
  // id, so scoping to the caller would need a separate read, and a
  // read-then-write is a hole.
  const result = await prisma.researchSection.updateMany({
    where: { id: sectionId, userId },
    data: { title },
  });

  return result.count > 0;
}

/**
 * Delete a section, and close the gap it leaves.
 *
 * **The renumber is not cosmetic.** `data-model.md` §6 makes `order` contiguous
 * from 0 an invariant the action layer keeps, and a bare delete breaks it:
 * removing order 1 from `[0,1,2,3]` leaves `[0,2,3]`. The board renders
 * `order + 1`, so the outline then reads 1, 3, 4 after a reload, and `nextOrder`
 * takes max + 1 so every later section is appended past the gap rather than into
 * it.
 *
 * The delete and the renumber go in **one** batched `$transaction`, so there is
 * no observable state where the outline is missing a section *and* still has a
 * hole.
 *
 * **On the two-phase renumber, which this does not strictly need.** A shift-down
 * after a delete cannot collide on `@@unique([projectId, order])`, even in one
 * pass: read ascending, the i-th survivor always holds an order ≥ i, and slots
 * below i are already held by rows written earlier in the pass — so the slot
 * being written was just vacated, by the delete or by the previous statement.
 * `test/research-section-sql.test.ts` demonstrates that directly. The collision
 * hazard belongs to *permutations*, which is `reorderSections`.
 *
 * This still goes through the shared two-phase renumber (`sectionRenumberSql`)
 * for two reasons: one renumber implementation cannot diverge from the other,
 * and it is safe for any target ordering rather than only a monotonic one —
 * including a project whose orders are *already* holed, which is exactly the
 * state the bug this fixes used to leave behind. It is two set-based statements
 * whatever the outline's length; the per-row form it replaced was not free on
 * a remote database (a 27-row delete took ~5.6 s — see server/renumber.ts).
 *
 * **Deleting a chapter deletes its parts** in the same batch. Deleting a
 * chapter's last part leaves the chapter in place, empty, for the student to
 * add to again.
 *
 * Notes filed under this section survive it: `ResearchNote.sectionId` is
 * SetNull, so they return to the project-level list. That is what the delete
 * confirmation promises, and the migration test asserts it.
 *
 * A section inserted concurrently, between the read below and the write, could
 * leave one gap behind. That is self-healing — the next delete or reorder
 * renumbers everything — and the alternative is a lock the transaction pooler
 * cannot hold (architecture.md §2).
 */
export async function deleteSection(
  userId: string,
  sectionId: string,
): Promise<boolean> {
  // Owner-scoped, and needed for the renumber: the remaining rows have to be
  // found by project, and the project is only known from the row being removed.
  const section = await prisma.researchSection.findFirst({
    where: { id: sectionId, userId },
    select: { id: true, projectId: true, parentId: true },
  });

  if (!section) {
    return false;
  }

  const isChapterRow = section.parentId === null;
  const remaining = await prisma.researchSection.findMany({
    where: { projectId: section.projectId, userId, id: { not: sectionId } },
    orderBy: { order: "asc" },
    select: { id: true, parentId: true, order: true },
  });

  const orderedIds = remaining
    .filter((row) => !(isChapterRow && row.parentId === sectionId))
    .map((row) => row.id);

  await prisma.$transaction([
    // A chapter takes its parts with it, explicitly: the database refuses a
    // chapter delete that would orphan them (onDelete: Restrict), so student
    // writing only goes after the confirmation that counted it.
    ...(isChapterRow
      ? [prisma.researchSection.deleteMany({ where: { parentId: sectionId, projectId: section.projectId, userId } })]
      : []),
    prisma.researchSection.deleteMany({
      where: { id: sectionId, userId },
    }),
    ...renumberWrites(
      { projectId: section.projectId, userId },
      orderedIds,
      new Map(remaining.map((row) => [row.id, row.order])),
    ),
  ]);

  return true;
}

/**
 * Renumber the outline.
 *
 * **Two passes, and the reason is a constraint Prisma cannot show you.**
 * `@@unique([projectId, order])` is a plain unique index — not deferrable — so
 * it is checked after each statement rather than at commit. Writing the final
 * orders one row at a time therefore collides the moment any two rows swap: the
 * first statement moves a section onto an order the second has not vacated yet.
 * That is true even inside a single transaction, and
 * `test/research-section-sql.test.ts` asserts it against a real Postgres so
 * this shape cannot be "simplified" back into a bug.
 *
 * So: every row is parked on a negative order first, then given its final one.
 * Negatives cannot collide with the non-negative orders the un-parked rows
 * still hold, and by the time the final values are written every row has
 * vacated its old one.
 *
 * The array form of `$transaction` throughout, per data-model.md §7 — a batched
 * statement set, not an interactive session, which the pooler would make
 * unsafe. Both passes go in **one** batch so a failure cannot leave the outline
 * parked on negative orders.
 *
 * Every statement carries `userId` and `projectId`, so an id belonging to
 * someone else updates nothing instead of reordering a stranger's outline.
 *
 * **Refused, with nothing moved, unless the result is a valid outline**: the
 * ids must be exactly this project's rows, once each, and every part must stay
 * in its chapter's block (`outlineBlocksAreValid`). Returns false then.
 */
export async function reorderSections(
  userId: string,
  projectId: string,
  orderedIds: string[],
): Promise<boolean> {
  if (orderedIds.length === 0) {
    return true;
  }

  const rows = await prisma.researchSection.findMany({
    where: { projectId, userId },
    select: { id: true, parentId: true, order: true },
  });
  const parentOf = new Map(rows.map((row) => [row.id, row.parentId]));

  if (
    new Set(orderedIds).size !== orderedIds.length ||
    orderedIds.length !== rows.length ||
    orderedIds.some((id) => !parentOf.has(id)) ||
    !outlineBlocksAreValid(orderedIds.map((id, order) => ({ id, parentId: parentOf.get(id) ?? null, order })))
  ) {
    return false;
  }

  await prisma.$transaction(
    renumberWrites({ projectId, userId }, orderedIds, new Map(rows.map((row) => [row.id, row.order]))),
  );

  return true;
}

// --- Assignment (R4-7) -----------------------------------------------------

export type AssignmentOutcome =
  | { ok: true }
  | { ok: false; message: string };

/**
 * Assign a source to a section, or take it off.
 *
 * **The cross-project check is the point of this function.** A source from
 * project A must never be assignable to a section in project B, and the two
 * rows are fetched separately and compared rather than trusting either one's
 * parent chain — risk 9 again, and the reason `assignmentRefusal` exists as a
 * pure helper that a test can drive without a database.
 *
 * Both reads filter on `userId` **directly**. That is the security boundary; the
 * comparison afterwards is what lets the student be told *which* rule they hit,
 * and catches the case both rows are legitimately theirs but belong to two
 * different papers.
 *
 * `connect` / `disconnect` on the implicit relation rather than a raw write to
 * `_SectionSources`: the join table is Prisma's, and its composite primary key
 * already makes a double-submit a no-op on connect.
 */
export async function setSourceAssignment(
  userId: string,
  input: { sectionId: string; sourceId: string; assigned: boolean },
): Promise<AssignmentOutcome> {
  const [section, source] = await Promise.all([
    prisma.researchSection.findFirst({
      // Parts only: a chapter holds no sources of its own.
      where: { id: input.sectionId, userId, parentId: { not: null } },
      select: { id: true, projectId: true, userId: true },
    }),
    prisma.researchSource.findFirst({
      where: { id: input.sourceId, userId },
      select: { id: true, projectId: true, userId: true },
    }),
  ]);

  const refusal = assignmentRefusal(section, source);

  if (refusal || !section || !source) {
    return {
      ok: false,
      message: refusal ?? "That assignment could not be made.",
    };
  }

  // `update` rather than `updateMany` because only the former can operate on a
  // relation — and `where` still carries `userId` beside the id, which Prisma
  // permits on a unique-where as long as one unique field is present. The reads
  // above could in principle be stale by the time this runs, and repeating the
  // owner filter on the write costs nothing.
  await prisma.researchSection.update({
    where: { id: section.id, userId },
    data: {
      sources: input.assigned
        ? { connect: { id: source.id } }
        : { disconnect: { id: source.id } },
    },
  });

  return { ok: true };
}

/**
 * File a note under a section, or return it to the project-level list.
 *
 * Lives beside `setSourceAssignment` rather than in `notes.ts`, although it
 * writes the note table: both are the outline's assignment operation, and both
 * have to apply the same cross-project rule. Keeping them apart is how that rule
 * gets implemented twice and then diverges.
 *
 * **The difference from a source is that a note has one section, not many.**
 * `ResearchNote.sectionId` is a scalar, so filing a note under a section moves it
 * off whichever section it was under before — there is no state where a note is
 * in two places. The dialog says so rather than leaving a student to discover it.
 *
 * `sectionId: null` clears the assignment. Passing null skips the section lookup
 * entirely: there is no section to cross-check against, only a note to confirm
 * the caller owns.
 */
export async function setNoteAssignment(
  userId: string,
  input: { noteId: string; sectionId: string | null },
): Promise<AssignmentOutcome> {
  const [note, section] = await Promise.all([
    prisma.researchNote.findFirst({
      where: { id: input.noteId, userId },
      select: { id: true, projectId: true, userId: true },
    }),
    input.sectionId
      ? prisma.researchSection.findFirst({
          // Parts only: a chapter holds no notes of its own.
          where: { id: input.sectionId, userId, parentId: { not: null } },
          select: { id: true, projectId: true, userId: true },
        })
      : Promise.resolve(null),
  ]);

  if (!note) {
    return { ok: false, message: "That note could not be found." };
  }

  if (input.sectionId) {
    // The same rule, from the same helper, with the note standing where a source
    // stands: a note from project A can never be filed under a section in
    // project B, and neither row's parent chain is trusted to say so.
    const refusal = assignmentRefusal(section, note);

    if (refusal) {
      return {
        ok: false,
        // `assignmentRefusal` is written for sources, and its project-mismatch
        // wording says so. Reworded here rather than made generic, because a
        // student reading it should see the thing they were moving.
        message: refusal.replace(
          "A source can only be assigned to a section of the same project.",
          "A note can only be filed under a section of the same project.",
        ),
      };
    }
  }

  const result = await prisma.researchNote.updateMany({
    where: { id: input.noteId, userId },
    data: { sectionId: input.sectionId },
  });

  return result.count > 0
    ? { ok: true }
    : { ok: false, message: "That note could not be found." };
}

/**
 * Which sources are assigned anywhere in this project.
 *
 * One owner-scoped query, so the unassigned-source warning does not need the
 * full section list loaded to compute.
 */
export async function listAssignedSourceIds(
  userId: string,
  projectId: string,
): Promise<string[]> {
  const rows = await prisma.researchSection.findMany({
    where: { projectId, userId },
    select: { sources: { select: { id: true } } },
  });

  return [...new Set(rows.flatMap((row) => row.sources.map((s) => s.id)))];
}

// --- Briefs ----------------------------------------------------------------

export type BriefWrite = {
  sectionId: string;
  brief: Prisma.InputJsonValue;
  /** Who wrote it. Left out, nothing is recorded. */
  provider?: AiProvider;
  wasBackup?: boolean;
};

/**
 * Write the briefs from one generation run.
 *
 * **Regeneration preserves a hand-edited brief by default**, which is the
 * contract `Summary` already established and roadmap §7 asks R4 to mirror. The
 * `where` carries `briefEditedAt: null`, so a section the student corrected is
 * skipped by the write itself rather than by a decision made in application code
 * after a read — there is no window in which a concurrent edit is overwritten.
 *
 * `preserveEdited: false` is the explicit override, for a student who asks for a
 * regeneration knowing it will replace what they wrote. The UI has to say so
 * before passing it; nothing here assumes consent.
 *
 * The array form of `$transaction`, per data-model.md §7: a batched statement
 * set, so either every brief lands or none does, without an interactive session
 * the pooler cannot hold.
 */
export async function saveBriefs(
  userId: string,
  writes: BriefWrite[],
  options: { preserveEdited: boolean } = { preserveEdited: true },
): Promise<number> {
  if (writes.length === 0) {
    return 0;
  }

  const results = await prisma.$transaction(
    writes.map((write) =>
      prisma.researchSection.updateMany({
        where: {
          id: write.sectionId,
          userId,
          ...(options.preserveEdited ? { briefEditedAt: null } : {}),
        },
        data: {
          brief: write.brief,
          briefProvider: write.provider ?? null,
          briefWasBackup: write.wasBackup ?? null,
          generationCount: { increment: 1 },
          // Cleared on a regeneration that was allowed to replace an edit:
          // the marker saying a human corrected the text must not survive the
          // text it described. Exactly Summary's contract.
          briefEditedAt: null,
        },
      }),
    ),
  );

  return results.reduce((total, result) => total + result.count, 0);
}

/**
 * A brief corrected by hand.
 *
 * Free: no provider, no meter. Regenerating spends a generation and rewrites
 * every brief; this fixes the sentence that is wrong — the same trade
 * `updateArtifactContent` and `updateSummaryAction` make, and the reason
 * `briefEditedAt` exists at all.
 */
export async function updateBrief(
  userId: string,
  sectionId: string,
  brief: Prisma.InputJsonValue,
): Promise<boolean> {
  const result = await prisma.researchSection.updateMany({
    where: { id: sectionId, userId },
    data: { brief, briefEditedAt: new Date() },
  });

  return result.count > 0;
}

/** Word targets, set by hand. Null clears the target rather than zeroing it. */
export async function setWordTarget(
  userId: string,
  sectionId: string,
  wordTarget: number | null,
): Promise<boolean> {
  const result = await prisma.researchSection.updateMany({
    where: { id: sectionId, userId },
    data: { wordTarget },
  });

  return result.count > 0;
}
