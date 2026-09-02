// Numbers the Research Workspace enforces, kept apart from the schemas that
// apply them so the create dialog can show a counter against the same value
// the action validates against.

/**
 * A thesis title is a sentence, not a label — "Teacher workload and its
 * relationship to burnout among senior high school teachers in Region IV-A"
 * is an ordinary one, and a five-chapter title carrying its population, its
 * locale and its period runs longer still. Set at 300 because 200 truncates
 * ordinary titles; the library list ellipsises rather than growing a row.
 */
export const RESEARCH_TITLE_MAX_LENGTH = 300;

/** Free text, and only used to set a prompt's register. A phrase, not prose. */
export const RESEARCH_FIELD_MAX_LENGTH = 80;

/**
 * How many un-archived projects one account may hold at once.
 *
 * Archiving is what keeps this from being a wall: a finished paper leaves the
 * count without being destroyed, so the cap limits work in progress rather
 * than work ever done. Enforced server-side in R0-5, where the create action
 * counts the caller's own rows before inserting.
 *
 * The number itself is a placeholder — no product decision has set it, and
 * `roadmap.md` §3 names the cap without a value. It is deliberately loose:
 * a student with more than this many papers running at once has a problem
 * this cap cannot solve.
 */
export const MAX_ACTIVE_RESEARCH_PROJECTS = 20;
