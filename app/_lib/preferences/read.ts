import { cache } from "react";
import { prisma } from "@/app/_lib/prisma";
import {
  PREFERENCE_DEFAULTS,
  getStartPagePath,
  normalizeLanguage,
  normalizeDensity,
  normalizeReminderHour,
  normalizeStartPage,
  normalizeTheme,
  normalizeWeekStart,
  type Density,
  type Language,
  type Theme,
  type StartPage,
  type WeekStart,
} from "@/app/_lib/preferences/defaults";

export type UserPreferences = {
  language: Language;
  startPage: StartPage;
  weekStartsOn: WeekStart;
  timeZoneAuto: boolean;
  theme: Theme;
  density: Density;
  reduceMotion: boolean;
  dailyReviewReminder: boolean;
  reminderHour: number;
  streakAtRisk: boolean;
  weeklySummary: boolean;
  productUpdates: boolean;
};

/** What a user with no row reads. Resolved once here so no caller branches on null. */
const resolvedDefaults: UserPreferences = {
  language: PREFERENCE_DEFAULTS.language,
  startPage: PREFERENCE_DEFAULTS.startPage,
  weekStartsOn: PREFERENCE_DEFAULTS.weekStartsOn,
  timeZoneAuto: PREFERENCE_DEFAULTS.timeZoneAuto,
  theme: PREFERENCE_DEFAULTS.theme,
  density: PREFERENCE_DEFAULTS.density,
  reduceMotion: PREFERENCE_DEFAULTS.reduceMotion,
  dailyReviewReminder: PREFERENCE_DEFAULTS.dailyReviewReminder,
  reminderHour: PREFERENCE_DEFAULTS.reminderHour,
  streakAtRisk: PREFERENCE_DEFAULTS.streakAtRisk,
  weeklySummary: PREFERENCE_DEFAULTS.weeklySummary,
  productUpdates: PREFERENCE_DEFAULTS.productUpdates,
};

async function loadPreferences(userId: string): Promise<UserPreferences> {
  const stored = await prisma.userPreference.findUnique({
    where: { userId },
    select: {
      language: true,
      startPage: true,
      weekStartsOn: true,
      timeZoneAuto: true,
      theme: true,
      density: true,
      reduceMotion: true,
      dailyReviewReminder: true,
      reminderHour: true,
      streakAtRisk: true,
      weeklySummary: true,
      productUpdates: true,
    },
  });

  // A missing row is the normal state for a user who has never opened
  // settings, not an error and not something to fix by writing one. Reading a
  // page must never create data.
  if (!stored) {
    return resolvedDefaults;
  }

  // Normalized on the way out rather than trusted: these are plain text
  // columns, so an option retired between when it was written and now would
  // otherwise reach the UI as a value no control can display.
  return {
    language: normalizeLanguage(stored.language),
    startPage: normalizeStartPage(stored.startPage),
    weekStartsOn: normalizeWeekStart(stored.weekStartsOn),
    timeZoneAuto: stored.timeZoneAuto,
    theme: normalizeTheme(stored.theme),
    density: normalizeDensity(stored.density),
    reduceMotion: stored.reduceMotion,
    dailyReviewReminder: stored.dailyReviewReminder,
    // The one stored value that is not a boolean or a member of an option
    // list, so the only one a hand-edited row could put out of range.
    reminderHour: normalizeReminderHour(stored.reminderHour),
    streakAtRisk: stored.streakAtRisk,
    weeklySummary: stored.weeklySummary,
    productUpdates: stored.productUpdates,
  };
}

/**
 * Preferences for one user, deduplicated across a single render.
 *
 * Settings, the dashboard streak grid, and the post-login redirect all want
 * these, and more sections will as each phase lands, so the request-scoped
 * cache matters. The argument is a positional primitive for the same reason
 * `getUsageSnapshotForUser` in app/_lib/usage/period.ts takes one: `cache`
 * compares arguments with `Object.is`, and a fresh options object every call
 * would miss the cache every time.
 */
export const readPreferences = cache(loadPreferences);

/**
 * The path this user's start page preference points at.
 *
 * Lives here rather than in app/_lib/auth/redirects.ts so that module stays
 * Prisma-free — it is imported by the proxy, which runs on every request.
 * Callers pass the result in as `getPostAuthRedirect`'s fallback.
 */
export async function getStartPathForUser(userId: string) {
  const preferences = await readPreferences(userId);

  return getStartPagePath(preferences.startPage);
}
