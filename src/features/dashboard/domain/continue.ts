import type { ResearchPhase } from "@prisma/client";
import { getPhase } from "@/src/features/research/domain/phases";
import { researchChatHref } from "@/src/features/research/domain/chats";
import type { QuizSetSource } from "@/src/features/quizzes/domain/source";
import { toScorePercent } from "@/src/features/dashboard/domain/trends";

/** How many cards the Continue row holds. */
export const CONTINUE_LIMIT = 4;

export type ContinueKind = "Research" | "Chat" | "Document" | "Quiz";

export type ContinueItem = {
  key: string;
  kind: ContinueKind;
  title: string;
  /** One line on where it stands. */
  status: string;
  href: string;
  at: Date;
};

export type ContinueSources = {
  projects: Array<{
    id: string;
    title: string;
    phase: ResearchPhase;
    updatedAt: Date;
    sourceCount: number;
  }>;
  chats: Array<{
    id: string;
    title: string;
    mode: string;
    updatedAt: Date;
    researchProject: { id: string; title: string } | null;
    document: { id: string; title: string } | null;
  }>;
  documents: Array<{
    id: string;
    title: string;
    updatedAt: Date;
    hasSummary: boolean;
    hasFlashcards: boolean;
    hasQuiz: boolean;
  }>;
  quizzes: Array<{
    id: string;
    title: string;
    updatedAt: Date;
    source: QuizSetSource | null;
    questionCount: number;
    latestAttempt: { correctAnswers: number; totalQuestions: number; createdAt: Date } | null;
  }>;
};

function documentStatus(document: ContinueSources["documents"][number]) {
  if (!document.hasSummary) {
    return "No summary yet";
  }

  if (!document.hasFlashcards) {
    return "Summary ready · no flashcards yet";
  }

  if (!document.hasQuiz) {
    return "Flashcards ready · no quiz yet";
  }

  return "Summary, flashcards and quiz ready";
}

function quizStatus(quiz: ContinueSources["quizzes"][number]) {
  const prefix = quiz.source?.kind === "collection" ? "Collection quiz · " : "";
  const attempt = quiz.latestAttempt;

  if (attempt && attempt.totalQuestions > 0) {
    return `${prefix}last score ${toScorePercent(attempt.correctAnswers, attempt.totalQuestions)}%`;
  }

  const questions = `${quiz.questionCount} ${quiz.questionCount === 1 ? "question" : "questions"}`;

  return `${prefix}${questions} · not taken yet`;
}

/**
 * The most recent things across research, chats, documents and quizzes, newest
 * first.
 *
 * A quiz counts as touched when it was last taken, not only when it was last
 * written: retaking an old quiz is exactly what someone would come back to.
 */
export function buildContinueItems(
  sources: ContinueSources,
  limit = CONTINUE_LIMIT,
): ContinueItem[] {
  const items: ContinueItem[] = [
    ...sources.projects.map((project) => ({
      key: `project-${project.id}`,
      kind: "Research" as const,
      title: project.title,
      status: `${project.sourceCount} ${project.sourceCount === 1 ? "source" : "sources"} · ${getPhase(project.phase).label} in progress`,
      href: `/research/${encodeURIComponent(project.id)}`,
      at: project.updatedAt,
    })),
    ...sources.chats.map((chat) => {
      const project = chat.mode === "RESEARCH" ? chat.researchProject : null;

      return {
        key: `chat-${chat.id}`,
        kind: "Chat" as const,
        title: chat.title,
        status: project?.title ?? chat.document?.title ?? "General chat",
        href: project
          ? researchChatHref(project.id, chat.id)
          : `/study-partner?session=${encodeURIComponent(chat.id)}`,
        at: chat.updatedAt,
      };
    }),
    ...sources.documents.map((document) => ({
      key: `document-${document.id}`,
      kind: "Document" as const,
      title: document.title,
      status: documentStatus(document),
      href: `/documents/${encodeURIComponent(document.id)}`,
      at: document.updatedAt,
    })),
    ...sources.quizzes.map((quiz) => {
      const takenAt = quiz.latestAttempt?.createdAt;

      return {
        key: `quiz-${quiz.id}`,
        kind: "Quiz" as const,
        title: quiz.source?.label ?? quiz.title,
        status: quizStatus(quiz),
        href: `/quizzes?set=${encodeURIComponent(quiz.id)}`,
        at: takenAt && takenAt > quiz.updatedAt ? takenAt : quiz.updatedAt,
      };
    }),
  ];

  return items
    .sort((a, b) => b.at.getTime() - a.at.getTime() || a.key.localeCompare(b.key))
    .slice(0, limit);
}

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const SHORT_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function zonedParts(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).formatToParts(date);
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const year = read("year");
  const month = read("month");
  const day = read("day");

  return { year, month, day, weekday: new Date(Date.UTC(year, month - 1, day)).getUTCDay() };
}

/** "Nov 30" in the user's calendar, with the year added when it is not this one. */
export function formatShortDate(date: Date, timeZone: string, now = new Date()) {
  const parts = zonedParts(date, timeZone);
  const label = `${SHORT_MONTHS[parts.month - 1]} ${parts.day}`;

  return parts.year === zonedParts(now, timeZone).year ? label : `${label}, ${parts.year}`;
}

/** "Wed 2 Dec", the date beside the Home title, in the user's calendar. */
export function formatHomeDate(date: Date, timeZone: string) {
  const parts = zonedParts(date, timeZone);

  return `${SHORT_WEEKDAYS[parts.weekday]} ${parts.day} ${SHORT_MONTHS[parts.month - 1]}`;
}
