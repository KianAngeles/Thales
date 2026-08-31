import { NextResponse, type NextRequest } from "next/server";
import { buildOnboardingRedirect } from "@/app/_lib/auth/redirects";
import { getAppUserByAuthId } from "@/app/_lib/auth/users";
import { prisma } from "@/src/lib/db/client";
import {
  applyResponseCookies,
  createRouteHandlerSupabaseClient,
} from "@/src/lib/supabase/route-handler";
import { getZonedDayKey, resolveTimeZone } from "@/src/lib/time/zone";

// A route handler rather than a server action, for one reason: an action
// cannot set `Content-Disposition`, and without it the browser renders the
// JSON in a tab instead of saving it. `proxy.ts` excludes `/api`, so this
// authenticates itself the way the signed-file route does.

/**
 * Everything this account owns, as one JSON document.
 *
 * Flat top-level arrays rather than one deep tree. Artifacts point at their
 * owner directly as well as at their document — see the note on
 * `Summary.userId` — so nesting everything under documents would silently drop
 * a collection-backed quiz, which belongs to a collection and to no document
 * at all. Children with no independent identity (flashcards, questions,
 * attempts, messages, usage entries) stay nested under their parent.
 */
async function buildExport(userId: string) {
  const [
    user,
    preference,
    collections,
    documents,
    summaries,
    flashcardSets,
    quizSets,
    chatSessions,
    progressEvents,
    usagePeriods,
  ] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        displayName: true,
        timeZone: true,
        onboardingCompleted: true,
        onboardingCompletedAt: true,
        createdAt: true,
      },
    }),
    prisma.userPreference.findUnique({ where: { userId } }),
    prisma.collection.findMany({
      where: { userId },
      orderBy: { createdAt: "asc" },
    }),
    prisma.document.findMany({
      where: { userId },
      orderBy: { createdAt: "asc" },
    }),
    prisma.summary.findMany({
      where: { userId },
      orderBy: { createdAt: "asc" },
    }),
    prisma.flashcardSet.findMany({
      where: { userId },
      orderBy: { createdAt: "asc" },
      include: { cards: { orderBy: { createdAt: "asc" } } },
    }),
    prisma.quizSet.findMany({
      where: { userId },
      orderBy: { createdAt: "asc" },
      include: {
        questions: { orderBy: { createdAt: "asc" } },
        attempts: { orderBy: { createdAt: "asc" } },
      },
    }),
    prisma.chatSession.findMany({
      where: { userId },
      orderBy: { createdAt: "asc" },
      include: { messages: { orderBy: { createdAt: "asc" } } },
    }),
    prisma.progressEvent.findMany({
      where: { userId },
      orderBy: { createdAt: "asc" },
    }),
    prisma.usagePeriod.findMany({
      where: { userId },
      orderBy: { createdAt: "asc" },
      include: { entries: { orderBy: { createdAt: "asc" } } },
    }),
  ]);

  return {
    exportedAt: new Date().toISOString(),
    // Said outright rather than left to be discovered. `storagePath` names an
    // uploaded PDF that is not in this file — the bytes live in Supabase
    // Storage — and an export that listed those paths while quietly omitting
    // what they point at would read as complete when it is not.
    note: "Uploaded PDF files are not included. The text extracted from them is, on each document as `extractedText`.",
    account: user,
    preferences: preference,
    collections,
    documents,
    summaries,
    flashcardSets,
    quizSets,
    chatSessions,
    progressEvents,
    usagePeriods,
  };
}

export async function GET(request: NextRequest) {
  const response = NextResponse.next({ request });
  const supabase = createRouteHandlerSupabaseClient(request, response);
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("next", "/settings");

    return applyResponseCookies(response, NextResponse.redirect(loginUrl));
  }

  const appUser = await getAppUserByAuthId(user.id);

  if (!appUser) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("notice", "google-link-review");

    return applyResponseCookies(response, NextResponse.redirect(loginUrl));
  }

  if (!appUser.onboardingCompleted) {
    return applyResponseCookies(
      response,
      NextResponse.redirect(
        new URL(buildOnboardingRedirect("/settings"), request.url),
      ),
    );
  }

  const payload = await buildExport(appUser.id);
  // Dated in the student's own zone, so a file saved late on Sunday night is
  // not named for Monday.
  const dayKey = getZonedDayKey(new Date(), resolveTimeZone(appUser.timeZone));

  return applyResponseCookies(
    response,
    new NextResponse(JSON.stringify(payload, null, 2), {
      headers: {
        "content-type": "application/json; charset=utf-8",
        "content-disposition": `attachment; filename="thales-export-${dayKey}.json"`,
        // Never a shared cache: this is one account's entire library.
        "cache-control": "no-store, private",
      },
    }),
  );
}
