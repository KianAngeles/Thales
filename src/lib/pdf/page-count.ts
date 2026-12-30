/** The most the database column holds. */
const MAX_PAGE_COUNT = 2_147_483_647;

/** A count worth saving, or null: no pages means the reader never opened the file. */
export function toPageCount(pages: number): number | null {
  return Number.isInteger(pages) && pages > 0 && pages <= MAX_PAGE_COUNT ? pages : null;
}
