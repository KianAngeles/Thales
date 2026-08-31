import "server-only";

import { cookies } from "next/headers";
import {
  PREFERENCE_DEFAULTS,
  normalizeDensity,
  normalizeTheme,
  type Density,
  type Theme,
} from "@/src/features/settings/domain/defaults";

// How appearance reaches the first paint.
//
// The three settings here decide what the page looks like before any React
// runs, so the database cannot be the source of truth for rendering: reading it
// in the root layout would put a Prisma query in front of every request,
// including anonymous ones on the marketing pages. The cookie is what renders;
// `UserPreference` is the durable copy that carries the choice to a new device
// and reseeds this cookie on the next settings read.
//
// One cookie rather than three, encoded as a query string so a value added in a
// later phase does not need a new cookie or a parser change.

const COOKIE_NAME = "appearance";

// A year. Appearance is a preference, not a session — expiring it would silently
// hand the user back to their OS theme with no explanation.
const COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

export type Appearance = {
  theme: Theme;
  density: Density;
  reduceMotion: boolean;
};

export const APPEARANCE_DEFAULTS: Appearance = {
  theme: PREFERENCE_DEFAULTS.theme,
  density: PREFERENCE_DEFAULTS.density,
  reduceMotion: PREFERENCE_DEFAULTS.reduceMotion,
};

export function parseAppearance(value: string | undefined): Appearance {
  if (!value) {
    return APPEARANCE_DEFAULTS;
  }

  // Never throws: a hand-edited or truncated cookie falls back per field rather
  // than costing the user the whole page.
  const parsed = new URLSearchParams(value);

  return {
    theme: normalizeTheme(parsed.get("theme")),
    density: normalizeDensity(parsed.get("density")),
    reduceMotion: parsed.get("reduceMotion") === "1",
  };
}

function serializeAppearance(appearance: Appearance) {
  return new URLSearchParams({
    theme: appearance.theme,
    density: appearance.density,
    reduceMotion: appearance.reduceMotion ? "1" : "0",
  }).toString();
}

/** Read by the root layout on every request. */
export async function readAppearanceCookie(): Promise<Appearance> {
  const store = await cookies();

  return parseAppearance(store.get(COOKIE_NAME)?.value);
}

/**
 * The cookie as name, value, and options.
 *
 * Exposed separately because the OAuth callback builds its own `NextResponse`
 * and copies `set-cookie` headers onto it by hand, so it needs to set this the
 * same way rather than through the request-scoped store.
 *
 * `httpOnly` because nothing in the browser reads this — the server stamps the
 * attributes on `<html>` and the CSS does the rest.
 */
export function appearanceCookie(appearance: Appearance) {
  return {
    name: COOKIE_NAME,
    value: serializeAppearance(appearance),
    options: {
      path: "/",
      maxAge: COOKIE_MAX_AGE,
      httpOnly: true,
      sameSite: "lax" as const,
      secure: process.env.NODE_ENV === "production",
    },
  };
}

/** Written from a Server Function, the usual place `cookies().set` works. */
export async function writeAppearanceCookie(appearance: Appearance) {
  const store = await cookies();
  const { name, value, options } = appearanceCookie(appearance);

  store.set(name, value, options);
}
