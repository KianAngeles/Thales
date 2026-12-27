import { mayUseApp, type AgreementFields } from "@/src/features/legal/domain/agreement";

export const defaultAppRedirectPath = "/home";
export const onboardingPath = "/onboarding";

/**
 * The address the browser asked for, which Next doesn't tell server code. The
 * proxy sets it on every page request, over anything the browser sent.
 */
export const requestedPathHeader = "x-requested-path";

// Two different questions, deliberately two lists.
//
// Anonymous visitors may browse most of the app read-only, so "is this an app
// path?" and "does this path require a session?" stopped being the same
// question. Keeping one list meant narrowing the gate would also silently
// narrow the set of valid post-login destinations, throwing away deep links.

/** Valid `next=` destinations after signing in. The wider list. */
const appPathPrefixes = [
  "/home",
  "/library",
  "/study",
  // The pre-Graphite names stay valid destinations: an old bookmark or a
  // `next=` minted before the rename lands on its redirect, which then takes
  // it to the new page, instead of being dropped for the start page.
  "/dashboard",
  "/documents",
  "/flashcards",
  "/quizzes",
  "/settings",
  // Was missing, so `next=/study-partner` used to be dropped silently.
  "/study-partner",
  "/research",
] as const;

/** Paths an anonymous request is bounced away from. The narrower list. */
const authRequiredPrefixes = ["/settings"] as const;

function matchesPrefix(
  pathname: string,
  prefixes: readonly string[],
) {
  return prefixes.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

function resolveRelativePath(candidate: string | null | undefined) {
  if (!candidate) {
    return null;
  }

  const trimmed = candidate.trim();

  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) {
    return null;
  }

  try {
    return new URL(trimmed, "https://thales.local");
  } catch {
    return null;
  }
}

export function isAuthRequiredPath(pathname: string) {
  return matchesPrefix(pathname, authRequiredPrefixes);
}

/** The document detail page needs a real owned document, so it cannot render signed out. */
const documentDetailPattern = /^\/documents\/[^/]+$/;

/**
 * Where to land someone who just signed out.
 *
 * Most of the app renders signed out, so staying put is less jarring than
 * being thrown to a login form — you keep reading whatever you were reading,
 * minus your data. Only the handful of paths that genuinely cannot render
 * without an account fall back to Home.
 *
 * Takes a pathname, never a full URL: a query string could carry a `?set=` or
 * `?session=` deep link that only resolves for the signed-in owner, which
 * would bounce to /login and undo the point of this.
 */
export function resolveSignedOutPath(pathname: string | null | undefined) {
  if (
    !pathname ||
    !pathname.startsWith("/") ||
    pathname.startsWith("//") ||
    isAuthRequiredPath(pathname) ||
    documentDetailPattern.test(pathname) ||
    !matchesPrefix(pathname, appPathPrefixes)
  ) {
    return defaultAppRedirectPath;
  }

  return pathname;
}

export function resolveAppNextPath(
  candidate: string | null | undefined,
  fallback = defaultAppRedirectPath,
) {
  const relativeUrl = resolveRelativePath(candidate);

  if (!relativeUrl || !matchesPrefix(relativeUrl.pathname, appPathPrefixes)) {
    return fallback;
  }

  return `${relativeUrl.pathname}${relativeUrl.search}${relativeUrl.hash}`;
}

/** `notice` is one of the auth pages' own, for the step to show. */
export function buildOnboardingRedirect(next?: string | null, notice?: string) {
  const safeNext = resolveAppNextPath(next, "");
  const searchParams = new URLSearchParams({
    ...(safeNext ? { next: safeNext } : {}),
    ...(notice ? { notice } : {}),
  });
  const query = searchParams.toString();

  return query ? `${onboardingPath}?${query}` : onboardingPath;
}

/**
 * Where a user lands after signing in.
 *
 * `fallback` is the user's start page preference, and it only ever replaces the
 * default destination — an explicit `next=` still wins, because someone who
 * followed a link into the app asked to go somewhere specific and a setting
 * should not override that. Passed in rather than read here: this module is
 * imported by the proxy and has to stay free of Prisma.
 */
export function getPostAuthRedirect({
  next,
  user,
  fallback,
}: {
  next?: string | null;
  user: AgreementFields;
  fallback?: string;
}) {
  return mayUseApp(user)
    ? getSignedInRedirect(next, fallback)
    : buildOnboardingRedirect(next);
}

/** The same, for a student who is known to have agreed. */
export function getSignedInRedirect(
  next: string | null | undefined,
  fallback = defaultAppRedirectPath,
) {
  // Guarded rather than trusted: a start page that is no longer a valid app
  // path would otherwise become an open redirect target.
  const safeFallback = matchesPrefix(fallback, appPathPrefixes)
    ? fallback
    : defaultAppRedirectPath;

  return resolveAppNextPath(next, safeFallback);
}

export function buildGoogleAuthPath(
  next?: string | null,
  options?: {
    popup?: boolean;
  },
) {
  const safeNext = resolveAppNextPath(next, "");
  const searchParams = new URLSearchParams();

  if (safeNext) {
    searchParams.set("next", safeNext);
  }

  if (options?.popup) {
    searchParams.set("popup", "1");
  }

  const query = searchParams.toString();

  if (!query) {
    return "/api/auth/google";
  }

  return `/api/auth/google?${query}`;
}
