// "Regenerate everything" in up to three jobs, one server action each. What the
// browser and the server say to each other, and what the student reads.

export const REGENERATE_PARTS = ["summary", "flashcards", "quiz"] as const;
export type RegeneratePart = (typeof REGENERATE_PARTS)[number];

/** The most each part can cost. A part the document doesn't have is left out. */
export type RegeneratePrices = Partial<Record<RegeneratePart, number>>;

/** What the check before the first part answers. */
export type RegenerateCheck =
  | { status: "ready" }
  /** A part costs more than was shown. These are today's prices. */
  | { status: "price"; prices: RegeneratePrices }
  | { status: "gone" }
  | { status: "failed"; message: string };

export type RegeneratePartResult =
  | { status: "done" }
  /** It costs this much now, more than was agreed to, so it didn't run. */
  | { status: "price"; credits: number }
  /** The credits, or Google's AI for a scanned PDF, are used up. */
  | { status: "limit"; message: string }
  | { status: "failed"; message: string }
  | { status: "gone" };

export type RegenerateOutcome = {
  part: RegeneratePart;
  result:
    | RegeneratePartResult
    /** No answer came back, so nobody knows whether it was saved. */
    | { status: "lost" }
    /** Never asked for, because of what happened before it. */
    | { status: "skipped" };
};

export const NOTHING_TO_REGENERATE = "There is nothing left here to regenerate.";
export const REGENERATE_CHECKING = "Checking the price...";
export const PAGE_IS_BUSY =
  "Something else is still being saved or made. Nothing was started. Try again when it's done.";
export const REGENERATE_UNREACHABLE = "Thales can't be reached right now. Nothing was started. Try again in a moment.";

export function regenerateStep(index: number, total: number, part: RegeneratePart) {
  return `${index + 1} of ${total}: ${part}`;
}

function listed(parts: RegeneratePart[]) {
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts.join();
}

/** The words that change with how many things are meant. Cards are always several. */
function wordsFor(parts: RegeneratePart[]) {
  return parts.length > 1 || parts[0] === "flashcards"
    ? { were: "were", werent: "weren't", they: "They", their: "their", ones: "ones are", are: "are", theyre: "they're" }
    : { were: "was", werent: "wasn't", they: "It", their: "its", ones: "one is", are: "is", theyre: "it's" };
}

/** What to tell the student at the end: what is new, what failed and what was skipped. */
export function regenerateReport(outcomes: RegenerateOutcome[]): { text: string; allDone: boolean } {
  const partsWith = (status: RegenerateOutcome["result"]["status"]) =>
    outcomes.filter(({ result }) => result.status === status).map(({ part }) => part);
  const done = partsWith("done");
  const raised = partsWith("price");
  const gone = partsWith("gone");
  const lost = partsWith("lost");
  const skipped = partsWith("skipped");
  const sentences: string[] = [];

  if (done.length > 0) {
    sentences.push(`Your new ${listed(done)} ${wordsFor(done).are} ready.`);
  }

  // One reason for two parts is said once.
  const failures = new Map<string, RegeneratePart[]>();
  for (const { part, result } of outcomes) {
    if (result.status === "failed") failures.set(result.message, [...(failures.get(result.message) ?? []), part]);
  }
  for (const [message, parts] of failures) {
    const { they, werent, ones } = wordsFor(parts);
    // True of the part, but it would read as if nothing at all was saved. And
    // that it wasn't charged has just been said.
    const reason = message.replace(" Nothing was saved.", "").replace(" You weren't charged.", "").replace("Nothing was saved, and waiting", "Waiting");
    sentences.push(`The ${listed(parts)} failed. ${they} ${werent} charged, and your old ${ones} still here. ${reason}`);
  }

  if (raised.length > 0) {
    const { were, their } = wordsFor(raised);
    sentences.push(`The ${listed(raised)} ${were} skipped because ${their} price went up.`);
  }

  if (gone.length > 0) {
    const { were, theyre } = wordsFor(gone);
    sentences.push(`The ${listed(gone)} ${were} skipped because ${theyre} no longer here.`);
  }

  const limit = outcomes.find(({ result }) => result.status === "limit");
  if (limit?.result.status === "limit") {
    const rest = [limit.part, ...skipped];
    sentences.push(`${limit.result.message} The ${listed(rest)} ${wordsFor(rest).were} skipped.`);
  } else {
    if (lost.length > 0) {
      sentences.push(`Thales lost the connection while making the ${listed(lost)}. ${wordsFor(lost).they} may still finish and be charged, so reload this page in a few minutes before you try again.`);
    }
    if (skipped.length > 0) {
      sentences.push(`The ${listed(skipped)} ${wordsFor(skipped).werent} started.`);
    }
  }

  return { text: sentences.join(" "), allDone: done.length === outcomes.length };
}
