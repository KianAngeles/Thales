// Not in question.ts, which loads zod: the coach panel uses this in the browser.

/** Same text, allowing for a retype: spacing and capitals are not a new topic. */
export function normalizeTopic(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim().toLowerCase();
}
