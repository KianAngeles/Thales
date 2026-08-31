import "server-only";

import {
  appearanceCookie,
  writeAppearanceCookie,
  type Appearance,
} from "@/src/features/settings/server/appearance-cookie";
import { readPreferences } from "@/src/features/settings/server/read";

// Reseeding the appearance cookie from the stored row.
//
// The cookie is per-device and per-browser, so on a machine the user has never
// signed in on it simply does not exist and the page renders the OS theme. The
// row is the durable copy. Sign-in is the only moment both are in hand, which
// is what makes a chosen theme follow someone to a new device.

async function appearanceForUser(userId: string): Promise<Appearance> {
  const preferences = await readPreferences(userId);

  return {
    theme: preferences.theme,
    density: preferences.density,
    reduceMotion: preferences.reduceMotion,
  };
}

/** For Server Functions, which can write to the request-scoped cookie store. */
export async function seedAppearanceCookieForUser(userId: string) {
  await writeAppearanceCookie(await appearanceForUser(userId));
}

/**
 * For the OAuth callback, which assembles its own response and copies
 * `set-cookie` headers onto it rather than using the store.
 */
export async function appearanceCookieForUser(userId: string) {
  return appearanceCookie(await appearanceForUser(userId));
}
