// Which documents may be deleted because nothing uses them any more.
//
// Plain JavaScript (typed with JSDoc) so the app and the one-off cleanup
// script (`npm run cleanup:orphan-documents`, plain node) share one rule.
//
// A document is removable only when the Library does not show it (its origin
// is not LIBRARY and it is not filed in a Library collection) and nothing else
// refers to it: no research source (in a
// project being deleted, those are left out), no document chat, no summary,
// flashcard set or quiz, no progress event, and no chat message attachment.
// Anything visible in the Library, or used elsewhere, stays.

/** The only origin the Library lists; every other origin is hidden from it. */
export const LIBRARY_ORIGIN = /** @type {const} */ ("LIBRARY");

/**
 * @typedef {object} DocumentUse
 * @property {string} origin
 * @property {boolean} inCollection Filed in a Library collection.
 * @property {number} otherSources Research sources outside the project being deleted (or all, for the script).
 * @property {number} chatSessions
 * @property {number} progressEvents
 * @property {boolean} summary
 * @property {boolean} flashcardSet
 * @property {boolean} quizSet
 * @property {boolean} attachedToMessage
 */

/** @param {DocumentUse} use */
export function isOrphanedDocument(use) {
  return use.origin !== LIBRARY_ORIGIN && !use.inCollection &&
    use.otherSources === 0 && use.chatSessions === 0 && use.progressEvents === 0 &&
    !use.summary && !use.flashcardSet && !use.quizSet && !use.attachedToMessage;
}

/**
 * The Prisma `select` the rule reads. With a project id, that project's own
 * sources are not counted, because they are being deleted with it.
 * @param {string | null} exceptProjectId
 */
export function documentUseSelect(exceptProjectId) {
  return {
    id: true,
    origin: true,
    collectionId: true,
    storageBucket: true,
    storagePath: true,
    summary: { select: { id: true } },
    flashcardSet: { select: { id: true } },
    quizSet: { select: { id: true } },
    _count: {
      select: {
        researchSources: exceptProjectId ? { where: { projectId: { not: exceptProjectId } } } : true,
        chatSessions: true,
        progressEvents: true,
      },
    },
  };
}

/**
 * The same rule as a `where`, for re-checking inside the delete itself once the
 * project's own sources are gone.
 */
export const orphanedDocumentWhere = /** @type {const} */ ({
  origin: { not: LIBRARY_ORIGIN },
  collectionId: null,
  researchSources: { none: {} },
  chatSessions: { none: {} },
  progressEvents: { none: {} },
  summary: { is: null },
  flashcardSet: { is: null },
  quizSet: { is: null },
});

/**
 * @template {{ id: string, origin: string, collectionId: string | null, summary: unknown, flashcardSet: unknown, quizSet: unknown,
 *   _count: { researchSources: number, chatSessions: number, progressEvents: number } }} Row
 * @param {Row[]} rows
 * @param {Set<string>} attachedIds ids some chat message attaches
 * @returns {Row[]}
 */
export function keepOrphaned(rows, attachedIds) {
  return rows.filter((row) => isOrphanedDocument({
    origin: row.origin,
    inCollection: row.collectionId !== null,
    otherSources: row._count.researchSources,
    chatSessions: row._count.chatSessions,
    progressEvents: row._count.progressEvents,
    summary: Boolean(row.summary),
    flashcardSet: Boolean(row.flashcardSet),
    quizSet: Boolean(row.quizSet),
    attachedToMessage: attachedIds.has(row.id),
  }));
}

/**
 * Ids among `ids` that some chat message attaches. ChatMessage.attachedDocumentId
 * is a plain id with no foreign key, so the delete's `where` can't see it and
 * callers check it again right before deleting.
 * @param {{ chatMessage: { findMany: Function } }} db
 * @param {string[]} ids
 * @param {object} [sessionWhere] limit to some chats (project delete leaves out the project's own)
 * @returns {Promise<Set<string>>}
 */
export async function attachedDocumentIds(db, ids, sessionWhere) {
  if (ids.length === 0) return new Set();
  const messages = await db.chatMessage.findMany({
    where: { attachedDocumentId: { in: ids }, ...(sessionWhere ? { session: sessionWhere } : {}) },
    select: { attachedDocumentId: true },
  });
  return new Set(messages.map((message) => message.attachedDocumentId));
}

/**
 * Every hidden document nothing uses, across all users: what the cleanup
 * script lists, and deletes with --apply.
 * @param {{ document: { findMany: Function }, chatMessage: { findMany: Function } }} db a Prisma client
 */
export async function findOrphanedDocuments(db) {
  const rows = await db.document.findMany({
    where: { origin: { not: LIBRARY_ORIGIN } },
    orderBy: { createdAt: "asc" },
    select: { ...documentUseSelect(null), userId: true, title: true, createdAt: true, fileSizeBytes: true },
  });
  if (rows.length === 0) return [];
  return keepOrphaned(rows, await attachedDocumentIds(db, rows.map((row) => row.id)));
}
