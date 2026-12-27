"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/src/lib/db/client";
import {
  getCurrentUserState,
  requireOnboardedAppUser,
} from "@/src/server/auth/session";
import {
  TIME_ZONE_AUTO,
  normalizeDailyReviewTarget,
  normalizeDensity,
  normalizeLanguage,
  normalizeGroundingLevel,
  normalizeNewCardsPerDay,
  normalizePreferredProvider,
  normalizeQuizLength,
  normalizeQuizMode,
  normalizeReminderHour,
  normalizeResearchDraftMode,
  normalizeStartPage,
  normalizeStreakCountsAs,
  normalizeTheme,
  normalizeWeeklyGoalDays,
  normalizeWeekStart,
} from "@/src/features/settings/domain/defaults";
import { mayUseApp } from "@/src/features/legal/domain/agreement";
import { writeAppearanceCookie } from "@/src/features/settings/server/appearance-cookie";
import { readPreferences } from "@/src/features/settings/server/read";
import { isSupportedTimeZone } from "@/src/lib/time/zone";

// Called from the browser because the server has no other way to learn where
// the user is. Runs on every protected page load but only writes when the
// stored zone is actually wrong, so it settles after one request and stays
// quiet until the user travels.
export async function syncTimeZoneAction(timeZone: string) {
  // Returns rather than redirects when signed out or not agreed yet. This is the one action the
  // user never asks for — it fires from an effect — so a redirect here would
  // yank an anonymous visitor off whatever page they were reading. Every other
  // action is triggered deliberately, which is why redirecting is right there.
  const currentUser = await getCurrentUserState();
  const appUser = currentUser?.appUser;

  if (!appUser || !mayUseApp(appUser)) {
    return;
  }

  if (!isSupportedTimeZone(timeZone) || appUser.timeZone === timeZone) {
    return;
  }

  // A hand-picked zone outranks the browser. Without this the detected zone
  // would be written back on the very next page view and the setting would
  // look broken rather than unsupported — which is exactly why the General row
  // used to be read-only.
  const preferences = await readPreferences(appUser.id);

  if (!preferences.timeZoneAuto) {
    return;
  }

  await prisma.user.update({
    where: {
      id: appUser.id,
    },
    data: {
      timeZone,
    },
  });

  // The streak grid buckets by this zone, so the dashboard is stale the
  // moment it changes.
  revalidatePath("/home");
}

export type PreferenceFormState = {
  message?: string;
};

/**
 * The fields a settings control may write.
 *
 * A closed union rather than a string: this action takes its field name from
 * the client, so anything outside this list must be impossible to reach the
 * Prisma call, not merely unlikely to.
 */
export type PreferenceField =
  | "language"
  | "startPage"
  | "weekStartsOn"
  | "timeZone"
  | "theme"
  | "density"
  | "reduceMotion"
  | "dailyReviewReminder"
  | "reminderHour"
  | "streakAtRisk"
  | "weeklySummary"
  | "productUpdates"
  | "dailyReviewTarget"
  | "newCardsPerDay"
  | "defaultQuizMode"
  | "defaultQuizLength"
  | "shuffleQuestions"
  | "revealAnswers"
  | "weeklyGoalDays"
  | "streakCountsAs"
  | "preferredProvider"
  | "floatingAskWidget"
  | "askAboutSelection"
  | "grounding"
  | "researchDraftMode";

/** The two that decide how big tomorrow's review queue is. */
const reviewQueueFields = new Set<PreferenceField>([
  "dailyReviewTarget",
  "newCardsPerDay",
]);

/** The four QuizModeChooser opens with, read on the quizzes page. */
const quizDefaultFields = new Set<PreferenceField>([
  "defaultQuizMode",
  "defaultQuizLength",
  "shuffleQuestions",
  "revealAnswers",
]);

/** The two the dashboard's streak grid and week signal are built from. */
const streakFields = new Set<PreferenceField>([
  "weeklyGoalDays",
  "streakCountsAs",
]);

/** The four the Study Partner reads: who answers, how, and where it appears. */
const studyPartnerFields = new Set<PreferenceField>([
  "preferredProvider",
  "floatingAskWidget",
  "askAboutSelection",
  "grounding",
]);

/** The research workspace offers draft assist modes from this one (R5). */
const researchFields = new Set<PreferenceField>(["researchDraftMode"]);

/** The three that also have to reach the cookie the root layout renders from. */
const appearanceFields = new Set<PreferenceField>([
  "theme",
  "density",
  "reduceMotion",
]);

/**
 * Validate a single field and return the Prisma data for it.
 *
 * Hand-written rather than schema-driven on purpose: the repo has no zod and no
 * form library, and one preference field is not the place to introduce one.
 * Each branch normalizes to a known-good value, so an unrecognized string is
 * stored as the default rather than rejected — the same forgiving read the rest
 * of the preference layer does.
 */
function resolvePreferenceWrite(field: PreferenceField, value: string) {
  if (field === "language") {
    return { language: normalizeLanguage(value) };
  }

  if (field === "startPage") {
    return { startPage: normalizeStartPage(value) };
  }

  if (field === "weekStartsOn") {
    return { weekStartsOn: normalizeWeekStart(value) };
  }

  if (field === "theme") {
    return { theme: normalizeTheme(value) };
  }

  if (field === "density") {
    return { density: normalizeDensity(value) };
  }

  // Booleans are sent as strings because every control shares one action
  // signature; anything but "true" is false. Written out one branch per field
  // rather than looped over a set of names: a computed key would widen the
  // return type to a string index signature and hand Prisma an object it can
  // no longer check the field names of, which is the one thing this function
  // exists to prevent.
  if (field === "reduceMotion") {
    return { reduceMotion: value === "true" };
  }

  if (field === "dailyReviewReminder") {
    return { dailyReviewReminder: value === "true" };
  }

  if (field === "streakAtRisk") {
    return { streakAtRisk: value === "true" };
  }

  if (field === "weeklySummary") {
    return { weeklySummary: value === "true" };
  }

  if (field === "productUpdates") {
    return { productUpdates: value === "true" };
  }

  if (field === "shuffleQuestions") {
    return { shuffleQuestions: value === "true" };
  }

  if (field === "revealAnswers") {
    return { revealAnswers: value === "true" };
  }

  if (field === "reminderHour") {
    return { reminderHour: normalizeReminderHour(value) };
  }

  if (field === "dailyReviewTarget") {
    return { dailyReviewTarget: normalizeDailyReviewTarget(value) };
  }

  if (field === "newCardsPerDay") {
    return { newCardsPerDay: normalizeNewCardsPerDay(value) };
  }

  if (field === "defaultQuizMode") {
    return { defaultQuizMode: normalizeQuizMode(value) };
  }

  if (field === "defaultQuizLength") {
    return { defaultQuizLength: normalizeQuizLength(value) };
  }

  if (field === "weeklyGoalDays") {
    return { weeklyGoalDays: normalizeWeeklyGoalDays(value) };
  }

  if (field === "streakCountsAs") {
    return { streakCountsAs: normalizeStreakCountsAs(value) };
  }

  if (field === "floatingAskWidget") {
    return { floatingAskWidget: value === "true" };
  }

  if (field === "askAboutSelection") {
    return { askAboutSelection: value === "true" };
  }

  if (field === "preferredProvider") {
    return { preferredProvider: normalizePreferredProvider(value) };
  }

  if (field === "grounding") {
    return { grounding: normalizeGroundingLevel(value) };
  }

  // Its own normalizer, not the default: an unrecognised value is stored as
  // coach_only, the safest rung, never as up_to_draft (the D4 amendment).
  if (field === "researchDraftMode") {
    return { researchDraftMode: normalizeResearchDraftMode(value) };
  }

  // Time zone is the odd one: the zone itself lives on `User`, and what lands
  // in `UserPreference` is only the question of whether the browser is still
  // allowed to change it.
  if (value === TIME_ZONE_AUTO) {
    return { timeZoneAuto: true };
  }

  if (!isSupportedTimeZone(value)) {
    return null;
  }

  return { timeZoneAuto: false };
}

/**
 * Save one preference.
 *
 * One field per call rather than a whole form, because settings controls save
 * the moment they change — there is no submit button to batch behind.
 */
export async function updatePreferenceAction(
  field: PreferenceField,
  value: string,
): Promise<PreferenceFormState> {
  const appUser = await requireOnboardedAppUser();
  const data = resolvePreferenceWrite(field, value);

  if (!data) {
    return { message: "That is not a setting this app recognizes." };
  }

  try {
    // Upsert rather than update: the create branch is what materializes the
    // row, since a user who has never changed a setting has none.
    const preferenceWrite = prisma.userPreference.upsert({
      where: { userId: appUser.id },
      create: { userId: appUser.id, ...data },
      update: data,
    });

    // The zone itself and the switch that stops browser auto-detection must
    // describe the same choice. Prisma's batch transaction is supported by
    // the PostgreSQL adapter used here and rolls both writes back if either
    // one fails.
    if (field === "timeZone" && value !== TIME_ZONE_AUTO) {
      await prisma.$transaction([
        preferenceWrite,
        prisma.user.update({
          where: { id: appUser.id },
          data: { timeZone: value },
        }),
      ]);
    } else {
      await preferenceWrite;
    }

    // Appearance renders from the cookie, so the row alone would save the
    // choice without applying it. Re-read rather than patched from `data`:
    // that keeps the cookie a faithful copy of the row even if a write ever
    // lands from somewhere else.
    if (appearanceFields.has(field)) {
      const saved = await prisma.userPreference.findUniqueOrThrow({
        where: { userId: appUser.id },
        select: { theme: true, density: true, reduceMotion: true },
      });

      await writeAppearanceCookie({
        theme: normalizeTheme(saved.theme),
        density: normalizeDensity(saved.density),
        reduceMotion: saved.reduceMotion,
      });
    }
  } catch {
    return { message: "Could not save that setting. Try again in a moment." };
  }

  revalidatePath("/settings");

  // Both of these change how the dashboard groups and buckets study activity,
  // so its cached render is wrong the moment they land.
  if (field === "weekStartsOn" || field === "timeZone") {
    revalidatePath("/home");
  }

  // The queue is assembled on the server from these two, so the review page
  // and the due-count banner in front of it are both wrong until they refetch.
  if (reviewQueueFields.has(field)) {
    revalidatePath("/flashcards");
    revalidatePath("/study");
    revalidatePath("/flashcards/review");
    revalidatePath("/home");
  }

  // The chooser is seeded from props the quizzes page reads, not from state it
  // fetches, so a saved default only reaches it through a fresh render.
  if (quizDefaultFields.has(field)) {
    revalidatePath("/quizzes");
    revalidatePath("/study");
  }

  // `streakCountsAs` changes which events the grid query counts at all, so it
  // rewrites the squares and the streak numbers rather than only the goal line.
  if (streakFields.has(field)) {
    revalidatePath("/home");
  }

  // The widget is mounted in the app-wide layout, so turning it off is a
  // layout-level change rather than a page one. The workspace and the document
  // page read the other three when they render.
  if (studyPartnerFields.has(field)) {
    revalidatePath("/", "layout");
  }

  // The section editor and its mode picker render from this on the research
  // pages, so a saved change only reaches them through a fresh render.
  if (researchFields.has(field)) {
    revalidatePath("/research", "layout");
  }

  // Appearance is stamped on <html> in the root layout, so every route is
  // stale, not just the one the user is standing on.
  if (appearanceFields.has(field)) {
    revalidatePath("/", "layout");
  }

  return {};
}
