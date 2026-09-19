import "server-only";

import { Prisma } from "@prisma/client";
import { prisma } from "@/src/lib/db/client";
import { assignmentRefusal } from "@/src/features/research/domain/outline";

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

const sectionSelect = {
  id: true,
  slot: true,
  title: true,
  order: true,
  brief: true,
  wordTarget: true,
  generationCount: true,
  briefEditedAt: true,
  createdAt: true,
  updatedAt: true,
  projectId: true,
  // Ids only. The board resolves titles from the sources it already holds,
  // rather than paying for a join on every read — the same thing the project
  // page already does for note source titles.
  sources: { select: { id: true } },
} as const;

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

export type CreateSectionInput = {
  projectId: string;
  slot: string;
  title: string;
  wordTarget: number | null;
};

/**
 * A section the student added by hand.
 *
 * `slot` is free text by design — `ResearchSection.slot` is a String precisely
 * so a student may add a section no template ever named (data-model.md §3).
 */
export async function createSection(
  userId: string,
  input: CreateSectionInput,
): Promise<OutlineSection | null> {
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

  const row = await prisma.researchSection.create({
    data: {
      projectId: input.projectId,
      userId,
      slot: input.slot,
      title: input.title,
      wordTarget: input.wordTarget,
      order: await nextOrder(userId, input.projectId),
    },
    select: sectionSelect,
  });

  return toOutlineSection(row);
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
 * This still goes through `renumberStatements` for two reasons: one renumber
 * implementation cannot diverge from the other, and that helper is safe for any
 * target ordering rather than only a monotonic one — including a project whose
 * orders are *already* holed, which is exactly the state the bug this fixes used
 * to leave behind. The extra statements are free inside a batch that is already
 * being sent.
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
    select: { id: true, projectId: true },
  });

  if (!section) {
    return false;
  }

  const remaining = await prisma.researchSection.findMany({
    where: { projectId: section.projectId, userId, id: { not: sectionId } },
    orderBy: { order: "asc" },
    select: { id: true },
  });

  const orderedIds = remaining.map((row) => row.id);

  await prisma.$transaction([
    prisma.researchSection.deleteMany({
      where: { id: sectionId, userId },
    }),
    ...renumberStatements(userId, section.projectId, orderedIds),
  ]);

  return true;
}

/**
 * The statements that renumber a list of sections to `0..n-1`, collision-safely.
 *
 * Shared by `reorderSections` and `deleteSection` rather than written twice. Both
 * need the same two-phase shape for the same reason, and a second copy is how one
 * of them would later be "simplified" into the bug the other is protected from.
 *
 * Returns statements rather than executing them, so a caller can put them in the
 * same batch as its own write — which is what makes a delete-and-renumber atomic.
 */
function renumberStatements(
  userId: string,
  projectId: string,
  orderedIds: string[],
) {
  return [
    ...orderedIds.map((id, index) =>
      prisma.researchSection.updateMany({
        where: { id, projectId, userId },
        // -1 downward rather than 0 downward: 0 is a legitimate current order,
        // and parking a row on one that another row still holds is the very
        // collision this pass exists to avoid.
        data: { order: -(index + 1) },
      }),
    ),
    ...orderedIds.map((id, index) =>
      prisma.researchSection.updateMany({
        where: { id, projectId, userId },
        data: { order: index },
      }),
    ),
  ];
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
 */
export async function reorderSections(
  userId: string,
  projectId: string,
  orderedIds: string[],
): Promise<boolean> {
  if (orderedIds.length === 0) {
    return true;
  }

  await prisma.$transaction(
    renumberStatements(userId, projectId, orderedIds),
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
      where: { id: input.sectionId, userId },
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
          where: { id: input.sectionId, userId },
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
