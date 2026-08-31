// Client-side persistence for an in-progress flashcard quiz.
//
// The runner holds its whole attempt in component state, so a refresh, a
// back-navigation, or a mis-click on "Change quiz mode" used to discard every
// answer with no warning. Progress is stored per quiz set so a half-finished
// attempt can be picked up again.
//
// Nothing here is authoritative: it is a convenience cache that the user can
// discard at any time, and scoring still happens on the server from the
// submitted answers.

const STORAGE_PREFIX = "thales:quiz-progress:";

export type SavedQuizProgress = {
  quizSetId: string;
  // Fingerprint of the set as it was when saved. Regenerating a quiz replaces
  // its questions, which would leave stored answers pointing at rows that no
  // longer exist — so a mismatch invalidates the save.
  questionIds: string[];
  deck: Array<{ questionId: string; choiceOrder: number[] }>;
  currentIndex: number;
  answers: Record<string, number>;
  // Optional so saves written before skipping existed still load.
  skippedIds?: string[];
  showCorrectAnswer: boolean;
  shuffle: boolean;
  savedAt: number;
};

function getStorageKey(quizSetId: string) {
  return `${STORAGE_PREFIX}${quizSetId}`;
}

// Subscription plumbing so components can read this through
// useSyncExternalStore: localStorage is an external store, and reading it into
// state from an effect would both cascade renders and desync hydration.
const listeners = new Set<() => void>();

function emitChange() {
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeToQuizProgress(listener: () => void) {
  listeners.add(listener);
  // Fires for writes from other tabs; same-tab writes go through emitChange.
  window.addEventListener("storage", listener);

  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

// Returns the raw string rather than a parsed object so the snapshot is
// referentially stable — useSyncExternalStore loops forever on a fresh object.
export function readRawQuizProgress(quizSetId: string) {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    return window.localStorage.getItem(getStorageKey(quizSetId));
  } catch {
    // Storage can be unavailable (private browsing, blocked cookies).
    return null;
  }
}

function isRecordOfNumbers(value: unknown): value is Record<string, number> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every((entry) => Number.isInteger(entry))
  );
}

function isNumberArray(value: unknown): value is number[] {
  return Array.isArray(value) && value.every((entry) => Number.isInteger(entry));
}

// Anything unrecognized is treated as absent rather than thrown: this is a
// cache, and a stale or hand-edited entry must never break the quiz.
function parseProgress(raw: string, quizSetId: string): SavedQuizProgress | null {
  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (typeof parsed !== "object" || parsed === null) {
    return null;
  }

  const candidate = parsed as Record<string, unknown>;

  if (
    candidate.quizSetId !== quizSetId ||
    !Array.isArray(candidate.questionIds) ||
    !candidate.questionIds.every((entry) => typeof entry === "string") ||
    !Array.isArray(candidate.deck) ||
    !Number.isInteger(candidate.currentIndex) ||
    !isRecordOfNumbers(candidate.answers) ||
    typeof candidate.showCorrectAnswer !== "boolean" ||
    typeof candidate.shuffle !== "boolean" ||
    !Number.isInteger(candidate.savedAt)
  ) {
    return null;
  }

  const deck: SavedQuizProgress["deck"] = [];

  for (const entry of candidate.deck) {
    if (typeof entry !== "object" || entry === null) {
      return null;
    }

    const deckEntry = entry as Record<string, unknown>;

    if (typeof deckEntry.questionId !== "string" || !isNumberArray(deckEntry.choiceOrder)) {
      return null;
    }

    deck.push({ questionId: deckEntry.questionId, choiceOrder: deckEntry.choiceOrder });
  }

  // Tolerated rather than required: a save from before skipping existed is
  // still perfectly resumable, just without the "came back to this" marker.
  const skippedIds =
    Array.isArray(candidate.skippedIds) &&
    candidate.skippedIds.every((entry) => typeof entry === "string")
      ? (candidate.skippedIds as string[])
      : [];

  return {
    quizSetId,
    questionIds: candidate.questionIds as string[],
    deck,
    currentIndex: candidate.currentIndex as number,
    answers: candidate.answers,
    skippedIds,
    showCorrectAnswer: candidate.showCorrectAnswer,
    shuffle: candidate.shuffle,
    savedAt: candidate.savedAt as number,
  };
}

// Pure: it is called from render (via useMemo over the raw snapshot), so it
// must not write to storage. A save that fails validation is simply ignored,
// and the next save overwrites it.
export function parseQuizProgress(
  raw: string | null,
  quizSetId: string,
  questionIds: string[],
): SavedQuizProgress | null {
  if (!raw) {
    return null;
  }

  const progress = parseProgress(raw, quizSetId);

  if (!progress) {
    return null;
  }

  const matchesSet =
    progress.questionIds.length === questionIds.length &&
    progress.questionIds.every((id, index) => id === questionIds[index]);

  // The deck must cover exactly the questions in the set, or resuming would
  // drop or duplicate one.
  const deckIds = progress.deck.map((entry) => entry.questionId);
  const matchesDeck =
    deckIds.length === questionIds.length &&
    new Set(deckIds).size === deckIds.length &&
    deckIds.every((id) => questionIds.includes(id));

  if (
    !matchesSet ||
    !matchesDeck ||
    progress.currentIndex < 0 ||
    progress.currentIndex >= progress.deck.length
  ) {
    return null;
  }

  return progress;
}

export function saveQuizProgress(progress: SavedQuizProgress) {
  if (typeof window === "undefined") {
    return;
  }

  try {
    window.localStorage.setItem(
      getStorageKey(progress.quizSetId),
      JSON.stringify(progress),
    );
    emitChange();
  } catch {
    // A failed save just means no resume; it must not interrupt the quiz.
  }
}

export function clearQuizProgress(quizSetId: string) {
  if (typeof window === "undefined") {
    return;
  }

  try {
    window.localStorage.removeItem(getStorageKey(quizSetId));
    emitChange();
  } catch {
    // Nothing to do — see saveQuizProgress.
  }
}

// --- Reading many sets at once -------------------------------------------
//
// The library shows a status per card, which means asking storage about every
// set on screen. Returned as one JSON string rather than an object so
// useSyncExternalStore can compare snapshots: a string compares by value,
// while a freshly built object never equals the last one and would re-render
// forever.

export function readRawQuizProgressBundle(quizSetIds: string[]) {
  if (typeof window === "undefined") {
    return "[]";
  }

  return JSON.stringify(
    quizSetIds.map((id) => [id, readRawQuizProgress(id)] as const),
  );
}

/**
 * Validates each save against the set it belongs to, exactly as the single-set
 * path does — a regenerated quiz must not light up as "in progress".
 */
export function parseQuizProgressBundle(
  bundle: string,
  sets: Array<{ id: string; questionIds: string[] }>,
) {
  const rawById = new Map<string, string | null>();

  try {
    const entries = JSON.parse(bundle) as Array<[string, string | null]>;

    for (const [id, raw] of entries) {
      rawById.set(id, raw);
    }
  } catch {
    // Same posture as the rest of this module: an unreadable cache means no
    // resume offer, never a broken library.
  }

  const progressById: Record<string, SavedQuizProgress> = {};

  for (const set of sets) {
    const progress = parseQuizProgress(
      rawById.get(set.id) ?? null,
      set.id,
      set.questionIds,
    );

    if (progress) {
      progressById[set.id] = progress;
    }
  }

  return progressById;
}
