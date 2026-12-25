/**
 * What Home's "Up next" panel says: one headline about today's review queue,
 * then up to three smaller things worth doing. Pure, so the conditions that
 * decide whether a row shows are tested without a database.
 */

export type ReviewHeadline = {
  headline: string;
  detail: string;
  action: { label: string; href: string; primary: boolean } | null;
};

function plural(count: number, one: string, many: string) {
  return count === 1 ? one : many;
}

/**
 * The headline. `due` is the capped queue, the same number the sidebar and
 * Study show, so "Review now" opens exactly as many cards as it promises.
 */
export function describeReviewQueue({
  signedIn,
  due,
  queueDeckCount,
  deckCount,
  nextDueLabel,
}: {
  signedIn: boolean;
  /** Cards in today's queue, after the daily caps. */
  due: number;
  /** Distinct decks those cards come from. */
  queueDeckCount: number;
  /** Every deck the student has. */
  deckCount: number;
  /** When the next card comes due ("Thu 3 Dec"), or null when none is scheduled. */
  nextDueLabel: string | null;
}): ReviewHeadline {
  if (!signedIn) {
    // The first thing a new visitor reads, so it explains the product rather
    // than implying they already have an empty account.
    return {
      headline: "Turn what you're studying into recall practice",
      detail:
        "Upload a PDF or paste your notes, and Thales writes the summary, flashcards and quiz from it.",
      action: { label: "Create an account", href: "/signup", primary: true },
    };
  }

  if (due > 0) {
    return {
      headline: `${due} ${plural(due, "flashcard", "flashcards")} due today`,
      detail: `From ${queueDeckCount} ${plural(queueDeckCount, "deck", "decks")}`,
      action: { label: "Review now", href: "/flashcards/review", primary: true },
    };
  }

  if (deckCount > 0) {
    return {
      headline: "No flashcards due today",
      detail: nextDueLabel ? `Next card comes due ${nextDueLabel}` : "Nothing is scheduled yet",
      action: { label: "Open Study", href: "/study", primary: false },
    };
  }

  return {
    headline: "No flashcards yet",
    detail: "Make a deck from any document in your Library.",
    action: { label: "Open Library", href: "/library", primary: false },
  };
}

export type UpNextTask = {
  key: "weak-spots" | "summaries" | "sources";
  count: number;
  label: string;
  detail: string;
  action: string;
  href: string;
};

export type UpNextInput = {
  /** Questions missed on the latest attempt of each quiz. */
  weakSpotCount: number;
  /** Library documents with no summary yet, and the newest few of them. */
  unsummarized: { count: number; newest: Array<{ id: string; title: string }> };
  /** Sources in active projects with no publication year, grouped by project. */
  sourcesMissingYear: Array<{ projectId: string; projectTitle: string; count: number }>;
};

/** Up to three names, then "and N more". */
function listNames(names: string[], total: number, shown = 2) {
  const head = names.slice(0, shown);
  const rest = total - head.length;

  return rest > 0 ? `${head.join(", ")} and ${rest} more` : head.join(", ");
}

/**
 * The smaller rows, in order of how much waiting costs: missed questions
 * fade fastest, a summary unlocks the rest of a document, and a missing year
 * only matters when the paper is cited. A row with nothing to do is left out.
 */
export function buildUpNextTasks(input: UpNextInput): UpNextTask[] {
  const tasks: UpNextTask[] = [];

  if (input.weakSpotCount > 0) {
    tasks.push({
      key: "weak-spots",
      count: input.weakSpotCount,
      label: plural(
        input.weakSpotCount,
        "Quiz question you keep missing",
        "Quiz questions you keep missing",
      ),
      detail: "Missed on your latest try at each quiz",
      action: "Practice",
      href: "/quizzes/weak-spots",
    });
  }

  const { count: unsummarized, newest } = input.unsummarized;

  if (unsummarized > 0 && newest.length > 0) {
    tasks.push({
      key: "summaries",
      count: unsummarized,
      label: plural(unsummarized, "Document waiting on a summary", "Documents waiting on a summary"),
      detail: listNames(newest.map((document) => document.title), unsummarized),
      action: "Generate",
      // A summary is written one document at a time, so the button opens the
      // newest one rather than a list.
      href: `/documents/${newest[0].id}`,
    });
  }

  const projects = input.sourcesMissingYear.filter((project) => project.count > 0);
  const missingYear = projects.reduce((sum, project) => sum + project.count, 0);

  if (missingYear > 0) {
    tasks.push({
      key: "sources",
      count: missingYear,
      label: plural(missingYear, "Source missing a publication year", "Sources missing a publication year"),
      detail: listNames(projects.map((project) => project.projectTitle), projects.length),
      action: "Fix",
      href:
        projects.length === 1
          ? `/research/${encodeURIComponent(projects[0].projectId)}?panel=sources`
          : "/research",
    });
  }

  return tasks;
}
