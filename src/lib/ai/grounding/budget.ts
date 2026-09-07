// Sharing a character budget across several pieces of text, and running the
// work that fetches them without opening every socket at once.
//
// Both of these were written inside `collection-grounding.ts` for the
// multi-document quiz path. R3's source pack needs the same two things for the
// same reasons — a fixed grounding ceiling divided between uneven inputs, and
// a bounded fan-out over storage — so they moved here rather than being copied.
// A second water-filling implementation would drift from the first the moment
// either ceiling changed, and the failure would be silent: text quietly lost
// off the end of a prompt.
//
// No `server-only` marker: this is arithmetic and a promise pool, with no
// database, no environment, and nothing to leak. Keeping it importable makes
// it unit-testable without mocking a Prisma client.

/**
 * Hand out a character budget by water-filling: everyone asking for less than
 * an equal share gets all of it, and what they leave unclaimed is
 * redistributed to the ones that want more.
 *
 * A flat equal split would waste the budget whenever the inputs are uneven,
 * which they almost always are — four documents of 90k/5k/3k/2k would take
 * 18k each and throw away 10k of headroom the long one could have used.
 */
export function allocateBudget(lengths: number[], budget: number): number[] {
  const allocations = new Array<number>(lengths.length).fill(0);
  let remainingBudget = budget;
  let pending = lengths.map((length, index) => ({ length, index }));

  while (pending.length > 0 && remainingBudget > 0) {
    const fairShare = Math.floor(remainingBudget / pending.length);

    if (fairShare <= 0) {
      break;
    }

    const satisfied = pending.filter((entry) => entry.length <= fairShare);

    if (satisfied.length === 0) {
      // Everything left wants more than its share: split what remains evenly
      // and stop.
      for (const entry of pending) {
        allocations[entry.index] = fairShare;
      }

      return allocations;
    }

    for (const entry of satisfied) {
      allocations[entry.index] = entry.length;
      remainingBudget -= entry.length;
    }

    const claimed = new Set(satisfied.map((entry) => entry.index));
    pending = pending.filter((entry) => !claimed.has(entry.index));
  }

  return allocations;
}

/**
 * Run `run` over every item with at most `limit` in flight.
 *
 * Results come back in input order regardless of completion order, which is
 * what lets a caller zip them against the list they started with.
 */
export async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  run: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;

  const workers = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      for (;;) {
        const index = cursor++;

        if (index >= items.length) {
          return;
        }

        results[index] = await run(items[index]);
      }
    },
  );

  await Promise.all(workers);

  return results;
}
