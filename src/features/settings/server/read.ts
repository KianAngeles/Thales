import "server-only";

import { cache } from "react";
import { openRouterModels } from "@/src/lib/ai/providers/openrouter-models";
import { prisma } from "@/src/lib/db/client";
import { getOptionalOnboardedAppUser } from "@/src/server/auth/session";
import {
  PREFERENCE_DEFAULTS,
  getStartPagePath,
  normalizeDailyReviewTarget,
  normalizeLanguage,
  normalizeDensity,
  normalizeNewCardsPerDay,
  normalizeQuizLength,
  normalizeQuizMode,
  normalizeReminderHour,
  normalizeGroundingLevel,
  normalizePreferredProvider,
  normalizeResearchCitationStyle,
  normalizeResearchDraftMode,
  normalizeStartPage,
  normalizeStreakCountsAs,
  normalizeTheme,
  normalizeWeeklyGoalDays,
  normalizeWeekStart,
  type Density,
  type GroundingLevel,
  type Language,
  type PreferredProvider,
  type ResearchCitationStyle,
  type ResearchDraftMode,
  type QuizLength,
  type QuizMode,
  type StreakCountsAs,
  type Theme,
  type StartPage,
  type WeekStart,
} from "@/src/features/settings/domain/defaults";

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
  dailyReviewTarget: number;
  newCardsPerDay: number;
  defaultQuizMode: QuizMode;
  defaultQuizLength: QuizLength;
  shuffleQuestions: boolean;
  revealAnswers: boolean;
  weeklyGoalDays: number;
  streakCountsAs: StreakCountsAs;
  preferredProvider: PreferredProvider;
  floatingAskWidget: boolean;
  askAboutSelection: boolean;
  grounding: GroundingLevel;
  researchCitationStyle: ResearchCitationStyle;
  researchDraftMode: ResearchDraftMode;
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
  dailyReviewTarget: PREFERENCE_DEFAULTS.dailyReviewTarget,
  newCardsPerDay: PREFERENCE_DEFAULTS.newCardsPerDay,
  defaultQuizMode: PREFERENCE_DEFAULTS.defaultQuizMode,
  defaultQuizLength: PREFERENCE_DEFAULTS.defaultQuizLength,
  shuffleQuestions: PREFERENCE_DEFAULTS.shuffleQuestions,
  revealAnswers: PREFERENCE_DEFAULTS.revealAnswers,
  weeklyGoalDays: PREFERENCE_DEFAULTS.weeklyGoalDays,
  streakCountsAs: PREFERENCE_DEFAULTS.streakCountsAs,
  preferredProvider: PREFERENCE_DEFAULTS.preferredProvider,
  floatingAskWidget: PREFERENCE_DEFAULTS.floatingAskWidget,
  askAboutSelection: PREFERENCE_DEFAULTS.askAboutSelection,
  grounding: PREFERENCE_DEFAULTS.grounding,
  researchCitationStyle: PREFERENCE_DEFAULTS.researchCitationStyle,
  // up_to_draft: the default for a student who never chose (D4). The
  // missing-row branch below returns this object without normalizing anything,
  // which is what keeps "never chose" apart from "holds something unreadable".
  researchDraftMode: PREFERENCE_DEFAULTS.researchDraftMode,
};

/**
 * A stored choice of OpenRouter reads as the default while it is off. The row
 * keeps it, so the choice returns if OpenRouter does.
 */
function readPreferredProvider(stored: unknown) {
  const preferred = normalizePreferredProvider(stored);

  return preferred === "OPENROUTER" && !openRouterModels() ? PREFERENCE_DEFAULTS.preferredProvider : preferred;
}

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
      dailyReviewTarget: true,
      newCardsPerDay: true,
      defaultQuizMode: true,
      defaultQuizLength: true,
      shuffleQuestions: true,
      revealAnswers: true,
      weeklyGoalDays: true,
      streakCountsAs: true,
      preferredProvider: true,
      floatingAskWidget: true,
      askAboutSelection: true,
      grounding: true,
      researchCitationStyle: true,
      researchDraftMode: true,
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
    // Ints, so out of range the same way `reminderHour` is: these normalize
    // against their option lists rather than a bound, since the settings
    // controls can only render a value the list contains.
    dailyReviewTarget: normalizeDailyReviewTarget(stored.dailyReviewTarget),
    newCardsPerDay: normalizeNewCardsPerDay(stored.newCardsPerDay),
    defaultQuizMode: normalizeQuizMode(stored.defaultQuizMode),
    defaultQuizLength: normalizeQuizLength(stored.defaultQuizLength),
    shuffleQuestions: stored.shuffleQuestions,
    revealAnswers: stored.revealAnswers,
    weeklyGoalDays: normalizeWeeklyGoalDays(stored.weeklyGoalDays),
    streakCountsAs: normalizeStreakCountsAs(stored.streakCountsAs),
    preferredProvider: readPreferredProvider(stored.preferredProvider),
    floatingAskWidget: stored.floatingAskWidget,
    askAboutSelection: stored.askAboutSelection,
    grounding: normalizeGroundingLevel(stored.grounding),
    // Seeds the research create dialog. Normalized like every other plain
    // text column: a style retired between the write and now would otherwise
    // reach the dialog as a value no control can display.
    researchCitationStyle: normalizeResearchCitationStyle(
      stored.researchCitationStyle,
    ),
    // Not normalized like the others: an unrecognised value falls to
    // coach_only, the safest rung, rather than to the default, which is the
    // most permissive one. See normalizeResearchDraftMode.
    researchDraftMode: normalizeResearchDraftMode(stored.researchDraftMode),
  };
}

/**
 * Preferences for one user, deduplicated across a single render.
 *
 * Settings, the dashboard streak grid, and the post-login redirect all want
 * these, and more sections will as each phase lands, so the request-scoped
 * cache matters. The argument is a positional primitive for the same reason
 * `getUsageSnapshotForUser` in src/features/usage/server/period.ts takes one: `cache`
 * compares arguments with `Object.is`, and a fresh options object every call
 * would miss the cache every time.
 */
export const readPreferences = cache(loadPreferences);

/**
 * The same, for a surface that does not already have the user in hand.
 *
 * Signed out it returns defaults rather than redirecting, matching how
 * `listFlashcardSetsForCurrentUser` and friends treat an anonymous visitor:
 * these pages are browsable read-only, and a preference is the last thing that
 * should be the reason someone is bounced to a login screen.
 */
export const readPreferencesForCurrentUser = cache(async () => {
  const appUser = await getOptionalOnboardedAppUser();

  return appUser ? readPreferences(appUser.id) : resolvedDefaults;
});

/**
 * The path this user's start page preference points at.
 *
 * Lives here rather than in src/server/auth/redirects.ts so that module stays
 * Prisma-free — it is imported by the proxy, which runs on every request.
 * Callers pass the result in as `getPostAuthRedirect`'s fallback.
 */
export async function getStartPathForUser(userId: string) {
  const preferences = await readPreferences(userId);

  return getStartPagePath(preferences.startPage);
}
