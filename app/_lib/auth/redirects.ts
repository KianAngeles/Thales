export const defaultAppRedirectPath = "/dashboard";
export const onboardingPath = "/onboarding";

// Two different questions, deliberately two lists.
//
// Anonymous visitors may browse most of the app read-only, so "is this an app
// path?" and "does this path require a session?" stopped being the same
// question. Keeping one list meant narrowing the gate would also silently
// narrow the set of valid post-login destinations, throwing away deep links.

/** Valid `next=` destinations after signing in. The wider list. */
const appPathPrefixes = [
  "/dashboard",
  "/documents",
  "/flashcards",
  "/quizzes",
  "/settings",
  // Was missing, so `next=/study-partner` used to be dropped silently.
  "/study-partner",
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
 * without an account fall back to the dashboard.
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

export function buildOnboardingRedirect(next?: string | null) {
  const safeNext = resolveAppNextPath(next, "");

  if (!safeNext) {
    return onboardingPath;
  }

  const searchParams = new URLSearchParams({
    next: safeNext,
  });

  return `${onboardingPath}?${searchParams.toString()}`;
}

export function getPostAuthRedirect({
  next,
  onboardingCompleted,
}: {
  next?: string | null;
  onboardingCompleted: boolean;
}) {
  if (!onboardingCompleted) {
    return buildOnboardingRedirect(next);
  }

  return resolveAppNextPath(next);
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
