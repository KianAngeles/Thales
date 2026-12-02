// The rules behind the Library and the document page that are worth testing
// on their own: which status tag a document wears, which documents a filter
// chip keeps, which output a document is missing first, and what the one
// primary button on a document should do.
//
// Client-safe: the Library is a client component and the document page is a
// server one, and both read these.

import type { DocumentView } from "@/src/features/documents/domain/document-view";

/** What a document needs for the rules here. Counts, never estimates. */
export type DocumentOutputs = {
  hasSummary: boolean;
  flashcardCount: number;
  quizQuestionCount: number;
};

export type Readiness = "ready" | "partial" | "new";

export const READINESS_LABELS: Record<Readiness, string> = {
  ready: "Ready to study",
  partial: "Partly set up",
  new: "New",
};

/**
 * Ready once all three outputs exist, New while none do, Partly set up in
 * between. Counted by what exists rather than by the summary alone: a deck
 * written before the summary is still progress.
 */
export function getReadiness(document: DocumentOutputs): Readiness {
  const made = [
    document.hasSummary,
    document.flashcardCount > 0,
    document.quizQuestionCount > 0,
  ].filter(Boolean).length;

  return made === 3 ? "ready" : made === 0 ? "new" : "partial";
}

export type LibraryChip = "needs-summary" | "no-flashcards";

export const LIBRARY_CHIPS: Array<{ id: LibraryChip; label: string }> = [
  { id: "needs-summary", label: "waiting on a summary" },
  { id: "no-flashcards", label: "without flashcards" },
];

export function matchesChip(document: DocumentOutputs, chip: LibraryChip | null) {
  if (chip === "needs-summary") {
    return !document.hasSummary;
  }

  if (chip === "no-flashcards") {
    return document.flashcardCount === 0;
  }

  return true;
}

export function countChips(documents: readonly DocumentOutputs[]) {
  return {
    "needs-summary": documents.filter((document) => matchesChip(document, "needs-summary")).length,
    "no-flashcards": documents.filter((document) => matchesChip(document, "no-flashcards")).length,
  } satisfies Record<LibraryChip, number>;
}

export type LibrarySort = "recent" | "title" | "progress";

export const LIBRARY_SORTS: Array<{ id: LibrarySort; label: string }> = [
  { id: "recent", label: "Recently updated" },
  { id: "progress", label: "Least set up" },
  { id: "title", label: "Title A–Z" },
];

/** "all", "uncategorized", or a collection id. */
export type CollectionTab = string;

export type FilterableDocument = DocumentOutputs & {
  title: string;
  fileName: string | null;
  collectionId: string | null;
};

/**
 * The visible list: collection tab, then search, then chip, then sort. The
 * server hands documents over newest first, so "recent" keeps that order.
 */
export function filterLibrary<T extends FilterableDocument>(
  documents: readonly T[],
  {
    collection,
    query,
    chip,
    sort,
  }: { collection: CollectionTab; query: string; chip: LibraryChip | null; sort: LibrarySort },
): T[] {
  const needle = query.trim().toLowerCase();
  const order = { new: 0, partial: 1, ready: 2 } as const;

  const kept = documents.filter((document) => {
    if (collection === "uncategorized" && document.collectionId) {
      return false;
    }

    if (collection !== "all" && collection !== "uncategorized" && document.collectionId !== collection) {
      return false;
    }

    if (
      needle &&
      !document.title.toLowerCase().includes(needle) &&
      !(document.fileName ?? "").toLowerCase().includes(needle)
    ) {
      return false;
    }

    return matchesChip(document, chip);
  });

  if (sort === "title") {
    return kept.sort((a, b) => a.title.localeCompare(b.title));
  }

  if (sort === "progress") {
    return kept.sort(
      (a, b) =>
        order[getReadiness(a)] - order[getReadiness(b)] || a.title.localeCompare(b.title),
    );
  }

  return kept;
}

export type OutputStep = {
  key: "summary" | "flashcards" | "quiz";
  label: string;
  done: boolean;
  status: string;
  action: string;
  href: string;
  /** Only the first missing output gets the primary button. */
  primary: boolean;
};

/**
 * Summary, Flashcards and Quiz, each with where it stands and what to do.
 *
 * Generating sends the student to that tab of the document rather than
 * starting a run from here: the generate buttons there carry the cost line,
 * and a run should never start without it.
 */
export function getOutputSteps(
  document: DocumentOutputs & {
    id: string;
    flashcardSetId: string | null;
    quizSetId: string | null;
    bestScorePercent: number | null;
  },
): OutputStep[] {
  const base = `/documents/${encodeURIComponent(document.id)}`;
  const hasCards = document.flashcardCount > 0 && document.flashcardSetId !== null;
  const hasQuiz = document.quizQuestionCount > 0 && document.quizSetId !== null;

  const steps: Array<Omit<OutputStep, "primary">> = [
    {
      key: "summary",
      label: "Summary",
      done: document.hasSummary,
      status: document.hasSummary ? "Ready" : "Not generated yet",
      action: document.hasSummary ? "View" : "Generate",
      href: `${base}?view=summary`,
    },
    {
      key: "flashcards",
      label: "Flashcards",
      done: hasCards,
      status: hasCards
        ? `${document.flashcardCount} ${document.flashcardCount === 1 ? "card" : "cards"}`
        : "Not generated yet",
      action: hasCards ? "Study" : "Generate",
      href: hasCards ? `/flashcards?set=${encodeURIComponent(document.flashcardSetId!)}` : `${base}?view=flashcards`,
    },
    {
      key: "quiz",
      label: "Quiz",
      done: hasQuiz,
      status: !hasQuiz
        ? "Not generated yet"
        : document.bestScorePercent === null
          ? `${document.quizQuestionCount} questions · not taken yet`
          : `Best ${document.bestScorePercent}%`,
      action: !hasQuiz ? "Generate" : document.bestScorePercent === null ? "Take" : "Retake",
      href: hasQuiz ? `/quizzes?set=${encodeURIComponent(document.quizSetId!)}` : `${base}?view=quiz`,
    },
  ];

  const firstMissing = steps.findIndex((step) => !step.done);

  return steps.map((step, index) => ({ ...step, primary: index === firstMissing }));
}

export type PrimaryAction =
  | { kind: "link"; label: string; href: string }
  | { kind: "tab"; label: string; tab: DocumentView };

/**
 * The one primary button on a document page: the most useful thing to do
 * next.
 *
 * Cards that are due come first, because reviewing on schedule is the part
 * that decays. Then the first output that is missing, in the order a study
 * pass runs. Then the quiz if it has never been taken, or scored under the
 * goal. Then the deck, which is always worth another pass.
 *
 * A missing output opens its tab, not a run: the generate button there shows
 * what it costs.
 */
export function choosePrimaryAction(
  document: DocumentOutputs & {
    flashcardSetId: string | null;
    quizSetId: string | null;
    dueCardCount: number;
    lastScorePercent: number | null;
  },
): PrimaryAction {
  const deck = document.flashcardSetId && document.flashcardCount > 0 ? document.flashcardSetId : null;
  const quiz = document.quizSetId && document.quizQuestionCount > 0 ? document.quizSetId : null;
  const plural = (count: number) => `${count} ${count === 1 ? "card" : "cards"}`;

  if (deck && document.dueCardCount > 0) {
    return { kind: "link", label: `Study ${plural(document.dueCardCount)}`, href: `/flashcards?set=${encodeURIComponent(deck)}` };
  }

  if (!document.hasSummary) {
    return { kind: "tab", label: "Generate summary", tab: "summary" };
  }

  if (!deck) {
    return { kind: "tab", label: "Generate flashcards", tab: "flashcards" };
  }

  if (!quiz) {
    return { kind: "tab", label: "Generate quiz", tab: "quiz" };
  }

  if (document.lastScorePercent === null) {
    return { kind: "link", label: "Take quiz", href: `/quizzes?set=${encodeURIComponent(quiz)}` };
  }

  if (document.lastScorePercent < 80) {
    return { kind: "link", label: "Retake quiz", href: `/quizzes?set=${encodeURIComponent(quiz)}` };
  }

  return { kind: "link", label: `Review ${plural(document.flashcardCount)}`, href: `/flashcards?set=${encodeURIComponent(deck)}` };
}

export type LibraryView = "grid" | "list";

/** A stored value read back from local storage, which may be anything. */
export function parseLibraryView(value: unknown): LibraryView {
  return value === "list" ? "list" : "grid";
}

export function libraryViewStorageKey(userId: string | null) {
  return `thales:library-view:${userId ?? "guest"}`;
}
