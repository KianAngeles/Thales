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

// --- R1: the question coach ------------------------------------------------

/**
 * The topic a student hands the coach.
 *
 * A topic is a sentence or two. The cap is not about the model's context,
 * which could take far more; it is about what the box is for. Someone pasting
 * three pages of notes here wants a different feature, and a prompt built from
 * that would be mostly their notes rather than their topic.
 */
export const RESEARCH_TOPIC_MAX_LENGTH = 500;

/** A research question is one sentence. Generous, because a good one is long. */
export const RESEARCH_QUESTION_MAX_LENGTH = 500;

/**
 * How many sub-questions the editor holds.
 *
 * The coach is asked for 2-4. Four is the ceiling because a paper with five
 * sub-questions is usually two papers; two is a suggestion the UI makes rather
 * than a rule the save enforces, since a question saved with none at all is
 * explicitly allowed by the roadmap.
 */
export const MAX_SUB_QUESTIONS = 4;

/** Scope entries, variables, and feasibility warnings are all short phrases. */
export const RESEARCH_LIST_ITEM_MAX_LENGTH = 300;

/** How many entries any one of those lists may hold. */
export const MAX_RESEARCH_LIST_ITEMS = 8;
