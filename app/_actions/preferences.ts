"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/app/_lib/prisma";
import {
  getCurrentUserState,
  requireOnboardedAppUser,
} from "@/app/_lib/auth/session";
import {
  TIME_ZONE_AUTO,
  normalizeLanguage,
  normalizeStartPage,
  normalizeWeekStart,
} from "@/app/_lib/preferences/defaults";
import { readPreferences } from "@/app/_lib/preferences/read";
import { isSupportedTimeZone } from "@/app/_lib/time-zone";

// Called from the browser because the server has no other way to learn where
// the user is. Runs on every protected page load but only writes when the
// stored zone is actually wrong, so it settles after one request and stays
// quiet until the user travels.
export async function syncTimeZoneAction(timeZone: string) {
  // Returns rather than redirects when signed out. This is the one action the
  // user never asks for — it fires from an effect — so a redirect here would
  // yank an anonymous visitor off whatever page they were reading. Every other
  // action is triggered deliberately, which is why redirecting is right there.
  const currentUser = await getCurrentUserState();
  const appUser = currentUser?.appUser;

  if (!appUser) {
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
  revalidatePath("/dashboard");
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
  | "timeZone";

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
    await prisma.userPreference.upsert({
      where: { userId: appUser.id },
      create: { userId: appUser.id, ...data },
      update: data,
    });

    // The zone is not a preference column, so it is a second write. Only ever
    // to a zone `isSupportedTimeZone` accepted above.
    if (field === "timeZone" && value !== TIME_ZONE_AUTO) {
      await prisma.user.update({
        where: { id: appUser.id },
        data: { timeZone: value },
      });
    }
  } catch {
    return { message: "Could not save that setting. Try again in a moment." };
  }

  revalidatePath("/settings");

  // Both of these change how the dashboard groups and buckets study activity,
  // so its cached render is wrong the moment they land.
  if (field === "weekStartsOn" || field === "timeZone") {
    revalidatePath("/dashboard");
  }

  return {};
}
