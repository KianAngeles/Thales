export const defaultAppRedirectPath = "/dashboard";
export const onboardingPath = "/onboarding";

const protectedAppPrefixes = [
  "/dashboard",
  "/documents",
  "/flashcards",
  "/quizzes",
  "/settings",
] as const;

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

export function isProtectedAppPath(pathname: string) {
  return protectedAppPrefixes.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

export function resolveProtectedNextPath(
  candidate: string | null | undefined,
  fallback = defaultAppRedirectPath,
) {
  const relativeUrl = resolveRelativePath(candidate);

  if (!relativeUrl || !isProtectedAppPath(relativeUrl.pathname)) {
    return fallback;
  }

  return `${relativeUrl.pathname}${relativeUrl.search}${relativeUrl.hash}`;
}

export function buildOnboardingRedirect(next?: string | null) {
  const safeNext = resolveProtectedNextPath(next, "");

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

  return resolveProtectedNextPath(next);
}

export function buildGoogleAuthPath(
  next?: string | null,
  options?: {
    popup?: boolean;
  },
) {
  const safeNext = resolveProtectedNextPath(next, "");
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
