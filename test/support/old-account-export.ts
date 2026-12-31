import type { PrismaClient } from "@prisma/client";

// "Export everything" as it was built before it was sent in pieces, copied as it
// stood: the whole library loaded at once. The new download is compared with it.

export async function buildOldExport(prisma: PrismaClient, userId: string) {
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
    problemReports,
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
    // Added since: the problems they reported.
    prisma.problemReport.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      select: { text: true, path: true, reference: true, messageId: true, createdAt: true },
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
    problemReports,
  };
}
