import "server-only";

import { DocumentOrigin } from "@prisma/client";
import { getDocumentStudyState } from "@/src/features/documents/server/documents";
import { prisma } from "@/src/lib/db/client";

// The floating helper is expected to answer "where do I find X?" as well as
// questions about the material, which means it needs to know what pages
// exist and what the student actually has. Both are small enough to put in
// the prompt directly.

const maxListedDocuments = 40;

const appRoutes = [
  ["/home", "Home — overall progress and what to pick up next"],
  ["/library", "Library — every document they are studying"],
  ["/documents/<id>", "A single document: its summary, flashcards, and quiz"],
  ["/study", "Study — flashcard decks and quizzes, with past attempts"],
  ["/flashcards/review", "Flashcard review — every card due today, across decks"],
  ["/research", "Research — research projects with sources and drafts"],
  ["/study-partner", "Chat — the full chat, where saved conversations live"],
  ["/settings", "Settings — account preferences"],
] as const;

function describeDocument(document: {
  id: string;
  title: string;
  state: ReturnType<typeof getDocumentStudyState>;
}) {
  const parts = [
    document.state.hasSummary ? "summary" : null,
    document.state.flashcardCount > 0 ? `${document.state.flashcardCount} flashcards` : null,
    document.state.quizQuestionCount > 0
      ? `quiz of ${document.state.quizQuestionCount} questions`
      : null,
    document.state.lastScorePercent !== null
      ? `last score ${document.state.lastScorePercent}%`
      : null,
  ].filter(Boolean);

  return `- "${document.title}" (/documents/${document.id}) — ${
    parts.length > 0 ? parts.join(", ") : "nothing generated yet"
  }`;
}

/**
 * A compact picture of the app and the student's library, so the helper can
 * point them at the right page instead of describing it.
 */
export async function buildNavigationContext(userId: string) {
  const documents = await prisma.document.findMany({
    where: {
      userId,
      origin: DocumentOrigin.LIBRARY,
    },
    orderBy: { updatedAt: "desc" },
    take: maxListedDocuments,
    select: {
      id: true,
      title: true,
      storagePath: true,
      extractionStatus: true,
      summary: { select: { id: true } },
      flashcardSet: { select: { id: true, _count: { select: { cards: true } } } },
      quizSet: {
        select: {
          id: true,
          _count: { select: { questions: true } },
          attempts: {
            orderBy: { createdAt: "desc" },
            take: 1,
            select: { correctAnswers: true, totalQuestions: true, createdAt: true },
          },
        },
      },
    },
  });

  const lines = [
    "You are inside the Thales study app and can point the student to its pages.",
    "",
    "Pages:",
    ...appRoutes.map(([path, description]) => `- ${path} — ${description}`),
    "",
    documents.length > 0
      ? "The student's documents, with what has been generated from each:"
      : "The student has no documents yet. Adding one happens on /documents.",
    ...documents.map((document) =>
      describeDocument({
        id: document.id,
        title: document.title,
        state: getDocumentStudyState(document),
      }),
    ),
    "",
    "When a page or document would answer the question, link to it in Markdown",
    "using its path, for example [Open the quiz](/documents/abc123). Link only to",
    "paths listed above — never invent one. Keep navigation answers to a sentence",
    "or two.",
    "",
    "If asked what to study, what to do next, or what needs work, answer from the",
    "list above and name specific documents — a low quiz score or a missing set of",
    "flashcards is the answer. Do not send the student to the dashboard to work it",
    "out for themselves.",
  ];

  return lines.join("\n");
}
