import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/src/lib/db/client";
import { getZonedDayKey, resolveTimeZone } from "@/src/lib/time/zone";
import { requireApiUser } from "@/src/server/guards/require-api-user";
import {
  checkRateLimit,
  rateLimits,
  retryAfterSeconds,
} from "@/src/server/guards/rate-limit";

export const maxDuration = 300;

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
    researchProjects,
    researchSources,
    researchNotes,
    researchArtifacts,
    researchSections,
    chatReplyFlags,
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
        agreedVersion: true,
        agreedAt: true,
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
    // Whole rows, R1’s question columns included: they are the student’s
    // own words, and an export that kept the title but dropped the research
    // question would be the more useful half missing.
    prisma.researchProject.findMany({
      where: { userId },
      orderBy: { createdAt: "asc" },
    }),
    // Whole rows again, cached card included. The card is the structured read
    // the student spent a generation on; exporting the citation without it
    // would hand back the reference list and drop the reading.
    prisma.researchSource.findMany({
      where: { userId },
      orderBy: { createdAt: "asc" },
    }),
    // The one part of a project nothing can reconstruct. A card can be
    // generated again; a note written at 2am cannot.
    prisma.researchNote.findMany({
      where: { userId },
      orderBy: { createdAt: "asc" },
    }),
    // Whole rows, content included. An artifact is the analysis the student
    // spent a generation on, and sourceIds is what makes it possible to say
    // afterwards which papers it was actually built from.
    prisma.researchArtifact.findMany({
      where: { userId },
      orderBy: { createdAt: "asc" },
    }),
    // The outline, brief included — the plan the paper is being written to, and
    // the thing a student would most obviously notice missing. `sources` comes
    // as ids rather than whole rows: the papers themselves are already in
    // `researchSources` above, and duplicating them per section would multiply
    // the file by the number of sections each one supports.
    prisma.researchSection.findMany({
      where: { userId },
      orderBy: [{ projectId: "asc" }, { order: "asc" }],
      include: { sources: { select: { id: true } } },
    }),
    // Flagged chat replies Thales keeps. The student's own rows only, and only
    // what they wrote or were shown: no ids, no provider, no source ids.
    prisma.chatReplyFlag.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      select: {
        reason: true,
        note: true,
        question: true,
        replyText: true,
        model: true,
        createdAt: true,
      },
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
    researchProjects,
    researchSources,
    researchNotes,
    researchArtifacts,
    researchSections,
    chatReplyFlags,
  };
}

export async function GET(request: NextRequest) {
  const auth = await requireApiUser(request, {
    mode: "redirect",
    next: "/settings",
    beforeAgreeing: true,
  });

  if (!auth.ok) {
    return auth.response;
  }

  const { appUser, finalizeResponse } = auth;

  // A dozen-odd unbounded queries over the whole library on every call, and no credit
  // is spent doing it — so the usage meter never sees this endpoint. It is the
  // most expensive thing an authenticated user can do for free.
  const limit = await checkRateLimit(rateLimits.export, appUser.id);

  if (!limit.ok) {
    return finalizeResponse(
      NextResponse.json(
        { message: "Too many exports. Try again later." },
        {
          status: 429,
          headers: { "retry-after": String(retryAfterSeconds(limit)) },
        },
      ),
    );
  }

  const payload = await buildExport(appUser.id);
  // Dated in the student's own zone, so a file saved late on Sunday night is
  // not named for Monday.
  const dayKey = getZonedDayKey(new Date(), resolveTimeZone(appUser.timeZone));

  return finalizeResponse(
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
