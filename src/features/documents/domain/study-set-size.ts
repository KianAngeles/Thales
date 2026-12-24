// How many flashcards or quiz questions a set holds. Plain values and
// arithmetic only: the picker imports this in the browser, and the server
// applies the same limits before it generates.

export const STUDY_SET_COUNTS = [10, 20, 30] as const;
export type StudySetCount = (typeof STUDY_SET_COUNTS)[number];
export type StudySetKind = "flashcards" | "quiz";
export const RECOMMENDED_STUDY_SET_COUNT: StudySetCount = 20;
export const MAX_STUDY_SET_ITEMS = 30;

/** The count a form posted, or null when it is not one the buttons offer. */
export function parseStudySetCount(value: unknown): StudySetCount | null {
  // Compared as written: `Number` would also read "1e1" or ["20"].
  return (
    STUDY_SET_COUNTS.find((count) => value === count || value === String(count)) ?? null
  );
}

export const CHOOSE_COUNT_MESSAGE = "Choose 10, 20 or 30.";
export const PRICE_CHANGED_MESSAGE = "The price changed. Check it and try again.";

const creditFormat = new Intl.NumberFormat("en-US");

/** Why a button that spends credits can't be pressed, or null when it can. */
export function creditShortage(price: number, creditsLeft: number): string | null {
  return price > creditsLeft
    ? `This needs up to ${creditFormat.format(price)} credits and you have ${creditFormat.format(creditsLeft)} left today.`
    : null;
}

/**
 * The price a form says the student was shown. Anything but a plain whole
 * number reads as 0: every real price is above that, so they are asked again.
 */
export function parseQuotedCredits(value: unknown): number {
  const credits = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : 0;

  return Number.isSafeInteger(credits) ? credits : 0;
}

export type StudySetPrices = Record<StudySetCount, number>;

export const MIN_STUDY_SET_ITEMS = 4;
export const WORDS_PER_STUDY_ITEM = 10;

/** Stands in for a word in writing that does not put spaces between them. */
const CHARS_PER_UNSPACED_WORD = 12;

/**
 * Roughly how many words there are to make items from.
 *
 * Table bars, rules and dashes are not words, so only tokens holding a letter
 * or digit count, toward either measure. The character measure is there for
 * writing such as Japanese, where a whole sentence is one token.
 */
export function countReadableWords(text: string): number {
  let tokens = 0;
  let chars = 0;

  for (const token of text.split(/\s+/)) {
    if (/[\p{L}\p{N}]/u.test(token)) {
      tokens += 1;
      chars += token.length;
    }
  }

  return Math.max(tokens, Math.floor(chars / CHARS_PER_UNSPACED_WORD));
}

/**
 * The count a source can support: thin material gives fewer items rather than
 * repeats or padding.
 *
 * `null` means the text can't be counted, such as a scanned PDF, so there is
 * no limit.
 */
export function limitStudySetCount(count: number, readableWords: number | null): number {
  if (readableWords === null) {
    return count;
  }

  const supported = Math.floor(readableWords / WORDS_PER_STUDY_ITEM);

  return Math.min(count, Math.max(MIN_STUDY_SET_ITEMS, supported));
}

/** The size a set keeps when it is regenerated: its own, within what is made. */
export function keptStudySetCount(items: number): number {
  return Math.min(MAX_STUDY_SET_ITEMS, Math.max(MIN_STUDY_SET_ITEMS, items));
}

/** What to say when fewer were made than asked for, or null when none are missing. */
export function shortSetLine(made: number, asked: number | null | undefined): string | null {
  // None at all means the set is gone, not that nothing good was made.
  return asked && made > 0 && made < asked
    ? `Made ${made} of the ${asked} you asked for. Thales only keeps good, different ones.`
    : null;
}

/** The sets each notice about a new set is about. */
const noticeKinds = new Map<unknown, StudySetKind>([
  ["flashcards-generated", "flashcards"],
  ["flashcards-regenerated", "flashcards"],
  ["quiz-generated", "quiz"],
  ["quiz-regenerated", "quiz"],
  ["collection-quiz-generated", "quiz"],
  ["collection-quiz-regenerated", "quiz"],
]);

/**
 * A page's notice, followed by the short-set line when it applies.
 *
 * Both parameters come from the address, so anyone can write them: `made` has
 * to be counted from the saved set.
 */
export function withShortSetLine<Notice extends { message: string }>(
  notice: Notice | undefined,
  params: { notice?: unknown; asked?: unknown },
  made: Partial<Record<StudySetKind, number>>,
): Notice | undefined {
  const kind = noticeKinds.get(params.notice);
  const line = kind ? shortSetLine(made[kind] ?? 0, parseStudySetCount(params.asked)) : null;

  return notice && line ? { ...notice, message: `${notice.message} ${line}` } : notice;
}

/**
 * The count rule every provider is given, so which one answers cannot change
 * how many come back.
 */
export function studySetCountRule(kind: StudySetKind, count: number) {
  const one = kind === "flashcards" ? "flashcard" : "question";

  return `- Create ${count} ${one}s. If the material does not support that many good, different ones, create as many as it does, down to ${MIN_STUDY_SET_ITEMS}. Never repeat a ${one} or pad with trivia. Never ask about the same fact twice in different words.`;
}
