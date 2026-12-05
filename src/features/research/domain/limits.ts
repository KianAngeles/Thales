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

/** Maximum length of a trimmed project chat message, in UTF-16 code units. */
export const maxResearchChatMessageCharacters = 4_000;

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

// --- R2: sources and notes -------------------------------------------------

/**
 * How many sources one project may hold.
 *
 * Decision D5. Fifty is the storage cap; it is not the number that reaches a
 * synthesis prompt — see `MAX_SYNTHESIS_SOURCES` below, which is the one with
 * a technical reason behind it.
 */
export const MAX_SOURCES_PER_PROJECT = 50;

/**
 * How many PDFs one upload may carry.
 *
 * Ten, and a batch above it is refused whole rather than truncated to the
 * first ten. A silently dropped tail is the failure a student would only
 * notice weeks later, when a paper they are certain they added turns out to
 * be missing from the reference list.
 *
 * The number is bounded from below by what one request has to hold: each file
 * is read into memory whole to be hashed, and `maxPdfUploadBytes` is 20 MB,
 * so ten is already 200 MB in the worst case. It is bounded from above by the
 * upload rate limit, which spends one slot per file — at 20 per ten minutes,
 * ten is exactly two full batches. Both of those ceilings move with this one
 * or not at all.
 */
export const MAX_SOURCE_UPLOAD_BATCH = 10;

/**
 * How many sources may participate in one synthesis.
 *
 * This number is a consequence, not a product decision. A cached source card
 * is ~1.5-2 kB, so twenty-five of them is ~50 kB — inside the 80 kB ceiling
 * `truncateGrounding` enforces, where fifty would not be
 * (`docs/research/architecture.md` §3). Above this the student chooses which
 * sources are in scope rather than the oldest silently falling off the end of
 * the prompt.
 *
 * Changing the ceiling, the card size, or what a card holds changes this
 * number. Nothing else should.
 */
export const MAX_SYNTHESIS_SOURCES = 25;

/**
 * How few qualifying sources make a synthesis not worth attempting.
 *
 * A product judgement, cheap to change, and named here rather than inline
 * because grounding-and-citations.md §5 says so. Below three there is nothing
 * to compare — two papers agreeing is a coincidence and one is a summary — so
 * the run is refused with a message naming how many qualify and why the others
 * do not. It is not attempted thinly.
 */
export const MIN_SYNTHESIS_SOURCES = 3;

/** A paper's title, which for a thesis can run long. */
export const SOURCE_TITLE_MAX_LENGTH = 400;

/** Journal name, publisher, and the short bibliographic fields beside them. */
export const SOURCE_FIELD_MAX_LENGTH = 200;

/** How many authors one source may list before the form stops accepting more. */
export const MAX_SOURCE_AUTHORS = 30;

/**
 * A pasted abstract.
 *
 * This is the field that makes ABSTRACT_ONLY reachable at all: the tier is
 * derived from what is stored, and until something could write an abstract,
 * no source could ever qualify for it. Long enough for a real one — a
 * structured abstract in health sciences runs past 1,500 characters.
 */
export const SOURCE_ABSTRACT_MAX_LENGTH = 4000;

/** Why a source was excluded from the review. A sentence, for the advisor. */
export const EXCLUSION_REASON_MAX_LENGTH = 300;

/**
 * A note holds a quotation or a paragraph of thinking, not a chapter. Large
 * enough for a long block quote with its context.
 */
export const NOTE_CONTENT_MAX_LENGTH = 4000;

/** "p. 12", "§3.2". Free text, and short. */
export const PAGE_REF_MAX_LENGTH = 40;

/** A theme label, not a description. */
export const THEME_TAG_MAX_LENGTH = 60;

/**
 * How many findings one source card carries.
 *
 * The cap is what keeps a card near ~1.5-2 kB, which is what makes
 * `MAX_SYNTHESIS_SOURCES` hold. A model that returns forty findings has
 * summarised the paper rather than read it.
 */
export const MAX_CARD_FINDINGS = 8;

/** How many stated limitations a card records. */
export const MAX_CARD_LIMITATIONS = 6;

/** Any one prose field on a card: the objective, a finding, a limitation. */
export const CARD_TEXT_MAX_LENGTH = 600;

/**
 * The longest "generate all missing cards" waits on its own before handing
 * back to the student.
 *
 * Groq's per-minute window reopens within a minute, so every ordinary wait is
 * well under this. Past it the refusal is a daily cap — hours, not seconds —
 * and a countdown through an afternoon is worse than saying so and stopping.
 *
 * Here rather than beside the batch action: a `"use server"` module may export
 * only async functions, and a constant exported from one fails the build while
 * typecheck and lint both pass.
 */
export const MAX_BATCH_WAIT_SECONDS = 180;

// --- R4: the outline -------------------------------------------------------

/** A section heading, which for a five-chapter thesis runs long. */
export const SECTION_TITLE_MAX_LENGTH = 200;

/**
 * The slot key on a section a student added themselves.
 *
 * Short because it is a key, not a label: the title carries the words a reader
 * sees, and `slot` exists so a rename cannot orphan the rows pointing at it.
 */
export const SECTION_SLOT_MAX_LENGTH = 60;

/**
 * How many sections one outline may hold.
 *
 * The templates ship four to five. The ceiling is for the sections a student
 * adds beyond them — appendices, a conceptual framework, a definition of terms —
 * and is set where one AI call can still write a brief for every one of them:
 * briefs are generated together in a single response, so the section count is
 * what bounds that response's size. Past this the generation would be truncated
 * mid-object, which reads to a student as a failed run.
 */
export const MAX_SECTIONS_PER_PROJECT = 15;

/**
 * Parts in one chapter (piece 2a). The ceiling above counts **chapters**,
 * because briefs are written per chapter and that is what bounds the outline
 * call. Parts are not in that call, so they get their own, roomier cap: the
 * largest starting list is nine parts, and Results gets one per sub-question.
 */
export const MAX_PARTS_PER_CHAPTER = 20;

/** Any one prose field on a brief: the argument, a literature point. */
export const BRIEF_TEXT_MAX_LENGTH = 800;

/**
 * How many literature points one brief carries.
 *
 * The model is asked for 2-5. The cap is what keeps the outline generation's
 * response inside its token ceiling once every section carries points of its
 * own, and a brief with a dozen is a literature review rather than a plan.
 */
export const MAX_BRIEF_LITERATURE_POINTS = 6;

/**
 * The largest word target a section may be given.
 *
 * A sanity bound on a hand-typed number, not a judgement about paper length: it
 * stops a typo of 120000 from rendering a total that makes the whole strip
 * meaningless.
 */
export const MAX_SECTION_WORD_TARGET = 50_000;

/**
 * The most characters a student's text in one section may hold.
 *
 * Set from the word target's own ceiling — about six characters a word — so a
 * section can always reach the largest target it can be given. The editor
 * never enforces this by cutting text short (a `maxLength` would silently
 * truncate a paste, which is editing the student's words); a save over the
 * limit is refused, and the text stays in the editor as typed.
 */
export const MAX_SECTION_TEXT_LENGTH = 300_000;
