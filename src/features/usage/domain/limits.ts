// Thresholds the usage bar reads, in domain/ rather than beside the queries in
// server/ because client components render that bar. Importing a number out of
// server/period.ts would pull the database layer into the browser bundle.
//
// This module predates the domain/server split and is where the idea came
// from: it was already isolated by hand, for exactly this reason, back when
// everything else in the folder sat next to Prisma.

/** Weighted tokens per credit. Keeps credits small enough to read at a glance. */
export const CREDIT_DIVISOR = 100;

/**
 * Output tokens cost roughly four times what input tokens do across all
 * three providers, so an answer is weighted accordingly rather than every
 * token counting the same.
 */
export const INPUT_WEIGHT = 1;
export const OUTPUT_WEIGHT = 4;

/** Rough characters per token. Only ever used for the pre-flight guess. */
export const CHARS_PER_TOKEN = 4;

/**
 * Gemini counts an inlined PDF by its pages, not by its text: 520 tokens each
 * is what Google reported on 2026-12-27, for text and scanned pages alike.
 */
export const TOKENS_PER_PDF_PAGE = 520;

/** Rough bytes per page, for a PDF whose pages nobody has counted. */
export const PDF_BYTES_PER_PAGE = 45_000;

/**
 * Share of the requested max_tokens a reply is assumed to actually use.
 * Every call site already passes a maxTokens ceiling, so the output side of
 * the estimate is a fraction of a known bound rather than a guess.
 */
export const OUTPUT_FILL = 0.6;

/** What each student's day opens with, wherever the day is opened. */
export const DEFAULT_ALLOWANCE_CREDITS = 2000;

/**
 * What it was until December 2026. A day opened then keeps it to its end, and
 * Settings mustn't call that a reduction.
 */
export const PREVIOUS_ALLOWANCE_CREDITS = 1000;

/**
 * Only fills `UsagePeriod.geminiRequestAllowance`, which is kept for history and
 * decides nothing. Gemini's real limits are settings (lib/config/env.ts), and
 * the count they apply to is server/gemini-day.ts.
 */
export const DEFAULT_GEMINI_REQUEST_ALLOWANCE = 18;

/**
 * How long a hold survives before it is assumed orphaned by a dead process.
 * Longer than any job: the host stops one 300 seconds after its request began,
 * which is before the hold.
 */
export const RESERVATION_TTL_MS = 5 * 60 * 1000;

export type UsageBand = "low" | "moderate" | "high" | "nearing" | "reached";

const bands: Array<{ upTo: number; band: UsageBand }> = [
  { upTo: 25, band: "low" },
  { upTo: 50, band: "moderate" },
  { upTo: 75, band: "high" },
  { upTo: 90, band: "nearing" },
  { upTo: 100, band: "reached" },
];

export function resolveUsageBand(percent: number): UsageBand {
  return bands.find((entry) => percent < entry.upTo)?.band ?? "reached";
}

/** What the bar reads at, and what the account menu says next to it. */
export const bandLabels: Record<UsageBand, string> = {
  low: "Low usage",
  moderate: "Moderate usage",
  high: "High usage",
  nearing: "Nearing limit",
  reached: "Limit reached",
};

/**
 * The one sentence shown on hover. Vague about the formula on purpose: the
 * weights are expected to move as real usage data comes in, and a tooltip
 * quoting numbers would go stale the first time they do.
 */
export const usageTooltip =
  "Based on how much AI processing your requests use. Longer prompts, attached PDFs, and complex tasks use more.";
