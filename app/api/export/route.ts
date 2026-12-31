import { Prisma, type ChatReplyFlag, type ProblemReport } from "@prisma/client";
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/src/lib/db/client";
import { getZonedDayKey, resolveTimeZone } from "@/src/lib/time/zone";
import { openLibrary, type JsonList } from "@/src/server/downloads/library-json";
import { inPieces } from "@/src/server/downloads/pieces";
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

// The answer is sent in pieces while it is read: the host refuses anything over
// 4.5 MB in one part, and a library with a few dozen papers is larger.

/**
 * Everything this account owns, as one JSON document.
 *
 * Flat top-level arrays rather than one deep tree. Artifacts point at their
 * owner directly as well as at their document — see the note on
 * `Summary.userId` — so nesting everything under documents would silently drop
 * a collection-backed quiz, which belongs to a collection and to no document
 * at all. Children with no independent identity (flashcards, questions,
 * attempts, messages, usage entries) stay nested under their parent.
 *
 * Whole rows, unless it says otherwise, so a new column is never left behind.
 */
const lists: JsonList[] = [
  { key: "collections", table: "Collection", read: (where) => prisma.collection.findMany({ where }) },
  { key: "documents", table: "Document", read: (where) => prisma.document.findMany({ where }) },
  { key: "summaries", table: "Summary", read: (where) => prisma.summary.findMany({ where }) },
  {
    key: "flashcardSets",
    table: "FlashcardSet",
    read: (where) => prisma.flashcardSet.findMany({ where }),
    nested: [
      { key: "cards", table: "Flashcard", parent: "flashcardSetId", then: "position", read: (id, userId) => prisma.flashcard.findMany({ where: { id, flashcardSet: { userId } } }) },
    ],
  },
  {
    key: "quizSets",
    table: "QuizSet",
    read: (where) => prisma.quizSet.findMany({ where }),
    nested: [
      { key: "questions", table: "QuizQuestion", parent: "quizSetId", then: "position", read: (id, userId) => prisma.quizQuestion.findMany({ where: { id, quizSet: { userId } } }) },
      { key: "attempts", table: "QuizAttempt", parent: "quizSetId", read: (id, userId) => prisma.quizAttempt.findMany({ where: { id, quizSet: { userId } } }) },
    ],
  },
  {
    key: "chatSessions",
    table: "ChatSession",
    read: (where) => prisma.chatSession.findMany({ where }),
    nested: [
      { key: "messages", table: "ChatMessage", parent: "sessionId", read: (id, userId) => prisma.chatMessage.findMany({ where: { id, session: { userId } } }) },
    ],
  },
  { key: "progressEvents", table: "ProgressEvent", read: (where) => prisma.progressEvent.findMany({ where }) },
  {
    key: "usagePeriods",
    table: "UsagePeriod",
    read: (where) => prisma.usagePeriod.findMany({ where }),
    nested: [
      { key: "entries", table: "UsageEntry", parent: "periodId", read: (id, userId) => prisma.usageEntry.findMany({ where: { id, period: { userId } } }) },
    ],
  },
  // R1’s question columns included: they are the student’s own words, and an
  // export that kept the title but dropped the research question would be the
  // more useful half missing.
  { key: "researchProjects", table: "ResearchProject", read: (where) => prisma.researchProject.findMany({ where }) },
  // The cached card included. The card is the structured read the student spent
  // a generation on; exporting the citation without it would hand back the
  // reference list and drop the reading.
  { key: "researchSources", table: "ResearchSource", read: (where) => prisma.researchSource.findMany({ where }) },
  // The one part of a project nothing can reconstruct. A card can be
  // generated again; a note written at 2am cannot.
  { key: "researchNotes", table: "ResearchNote", read: (where) => prisma.researchNote.findMany({ where }) },
  // Content included. An artifact is the analysis the student spent a
  // generation on, and sourceIds is what makes it possible to say afterwards
  // which papers it was actually built from.
  { key: "researchArtifacts", table: "ResearchArtifact", read: (where) => prisma.researchArtifact.findMany({ where }) },
  // The outline, brief included — the plan the paper is being written to, and
  // the thing a student would most obviously notice missing. `sources` comes
  // as ids rather than whole rows: the papers themselves are already in
  // `researchSources` above, and duplicating them per section would multiply
  // the file by the number of sections each one supports.
  {
    key: "researchSections",
    table: "ResearchSection",
    orderBy: Prisma.sql`t."projectId", t."order"`,
    read: (where) => prisma.researchSection.findMany({ where, include: { sources: { select: { id: true } } } }),
  },
  // Flagged chat replies Thales keeps. The student's own rows only, and only
  // what they wrote or were shown: no ids, no provider, no source ids.
  {
    key: "chatReplyFlags",
    table: "ChatReplyFlag",
    newestFirst: true,
    read: (where) =>
      prisma.chatReplyFlag.findMany({
        where,
        select: { id: true, reason: true, note: true, question: true, replyText: true, model: true, createdAt: true },
      }),
    write: ({ reason, note, question, replyText, model, createdAt }: ChatReplyFlag) =>
      ({ reason, note, question, replyText, model, createdAt }),
  },
  // The problems they reported, as they sent them.
  {
    key: "problemReports",
    table: "ProblemReport",
    newestFirst: true,
    read: (where) =>
      prisma.problemReport.findMany({
        where,
        select: { id: true, text: true, path: true, reference: true, messageId: true, createdAt: true },
      }),
    write: ({ text, path, reference, messageId, createdAt }: ProblemReport) =>
      ({ text, path, reference, messageId, createdAt }),
  },
];

/** What comes before the lists. */
async function readHead(userId: string, began: Date) {
  const [account, preferences] = await Promise.all([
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
  ]);

  return {
    exportedAt: began.toISOString(),
    // Said outright rather than left to be discovered. `storagePath` names an
    // uploaded PDF that is not in this file — the bytes live in Supabase
    // Storage — and an export that listed those paths while quietly omitting
    // what they point at would read as complete when it is not.
    note: "Uploaded PDF files are not included. The text extracted from them is, on each document as `extractedText`.",
    account,
    preferences,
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

  // The whole library is read on every call, however large, and no credit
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

  // Before the first byte, so a database that is down still answers as an error.
  const began = new Date();
  const [head, write] = await Promise.all([
    readHead(appUser.id, began),
    openLibrary(appUser.id, began, lists),
  ]);
  // Dated in the student's own zone, so a file saved late on Sunday night is
  // not named for Monday.
  const dayKey = getZonedDayKey(began, resolveTimeZone(appUser.timeZone));

  return finalizeResponse(
    new NextResponse(inPieces("export", (signal) => write(head, signal)), {
      headers: {
        "content-type": "application/json; charset=utf-8",
        "content-disposition": `attachment; filename="thales-export-${dayKey}.json"`,
        // Never a shared cache: this is one account's entire library.
        "cache-control": "no-store, private",
      },
    }),
  );
}
