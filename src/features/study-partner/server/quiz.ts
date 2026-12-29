import "server-only";

import { DocumentOrigin, type AiProvider } from "@prisma/client";
import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AiDocumentContext } from "@/src/lib/ai/grounding/fallback";
import type { QuizIntent } from "@/src/features/study-partner/domain/quiz-intent";
import { QUIZ_OFFER_OUT_OF_DATE } from "@/src/features/study-partner/domain/quiz-offer";
import { assertWarnedAbout, QuizChangedError } from "@/src/features/study-partner/server/replaced-quiz";
import { shortSetLine } from "@/src/features/documents/domain/study-set-size";
import { prisma } from "@/src/lib/db/client";
import { isUsageLimitError } from "@/src/features/usage/server/meter";
import { isOutOfTime } from "@/src/lib/ai/job-deadline";
import { ProviderChainError } from "@/src/lib/ai/provider-errors";
import { getErrorMessage, PublicError, reportInternalError } from "@/src/lib/errors";
import { buildQuizHref, type QuizChatAction } from "@/src/features/study-partner/domain/quiz-chat-action";
import {
  generateAndSaveDocumentQuiz,
  getQuizSourceBlocker,
  quizGenerationDocumentSelect,
  revalidateQuizRoutes,
  type QuizGenerationDocument,
} from "@/src/features/quizzes/server/generation";

// Chat with Thales asking the rest of the app to make something.
//
// Everything here is orchestration: which document the quiz should come
// from, and what to say about the result. The quiz itself is written and
// saved by src/features/quizzes/server/generation.ts — the same path the document page's
// "Generate quiz" button takes — so a chat-made quiz is indistinguishable
// from any other once it exists.

const MAX_SUGGESTED_DOCUMENTS = 3;
const MAX_LISTED_MATCHES = 4;
const MIN_TOPIC_MATCH_CHARS = 3;

export type ChatQuizTarget =
  | { kind: "document"; document: QuizGenerationDocument }
  // Nothing was generated, and the reply says why. Never phrased as though
  // a quiz exists — that is the whole point of resolving before generating.
  // `document` is the one meant, when there is one but it can't be read.
  | { kind: "unavailable"; reply: string; document: QuizGenerationDocument | null };

/** A reply that made a quiz, as the thread shows it. */
export type ChatQuizReply = {
  content: string;
  quiz: QuizChatAction;
  provider: AiProvider | null;
  model: string | null;
  degradedGrounding: boolean;
};

export type ChatQuizOutcome =
  | { status: "created"; reply: ChatQuizReply }
  /** The document got a quiz or scores the student wasn't warned about. */
  | { status: "changed" }
  | { status: "failed"; reason: string };

function normalizeForMatch(value: string) {
  return value
    .toLowerCase()
    .replace(/\.(pdf|docx?|txt|md)$/i, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * How well a document title answers "quiz me on X". Exact beats containment
 * so that a document literally called "Chapter 4" wins over "Chapter 4
 * problem set" — anything below that is a guess, and ties are asked about
 * rather than picked.
 */
function scoreTitleMatch(title: string, topic: string) {
  const normalizedTitle = normalizeForMatch(title);
  const normalizedTopic = normalizeForMatch(topic);

  if (!normalizedTitle || normalizedTopic.length < MIN_TOPIC_MATCH_CHARS) {
    return 0;
  }

  if (normalizedTitle === normalizedTopic) {
    return 3;
  }

  if (normalizedTitle.includes(normalizedTopic)) {
    return 2;
  }

  if (normalizedTopic.includes(normalizedTitle)) {
    return 1;
  }

  return 0;
}

async function buildNoSourceReply(userId: string) {
  const recent = await prisma.document.findMany({
    where: {
      userId,
      origin: DocumentOrigin.LIBRARY,
    },
    orderBy: {
      updatedAt: "desc",
    },
    take: MAX_SUGGESTED_DOCUMENTS,
    select: {
      id: true,
      title: true,
    },
  });

  if (recent.length === 0) {
    return [
      "I can only build a quiz from material you've saved, and your library is empty right now.",
      "",
      "Add a document in [your library](/library) — or attach a PDF to this conversation — and I'll turn it into a quiz.",
    ].join("\n");
  }

  return [
    "I build quizzes from your saved material, so I need to know which document to use.",
    "",
    "Attach one to this conversation, or tell me which of these to quiz you on:",
    "",
    ...recent.map(
      (document) => `- [${document.title}](/documents/${document.id})`,
    ),
  ].join("\n");
}

type DocumentPick<Row> =
  | { kind: "picked"; document: Row }
  | { kind: "tied"; documents: Row[] }
  | { kind: "none" };

/**
 * Which of the student's documents a quiz request means, from titles alone.
 * Newest first. Shared with the page that shows an old offer again, which has
 * many requests to answer and reads no text until it knows which documents.
 */
export function pickQuizDocument<Row extends { id: string; title: string }>(
  documents: Row[],
  { topic, attachedId }: { topic: string | undefined; attachedId: string | null },
): DocumentPick<Row> {
  const attached = documents.find((document) => document.id === attachedId);

  if (topic) {
    const scored = documents
      .map((document) => ({
        document,
        score: scoreTitleMatch(document.title, topic),
      }))
      .filter((entry) => entry.score > 0);

    const bestScore = Math.max(0, ...scored.map((entry) => entry.score));
    const best = scored
      .filter((entry) => entry.score === bestScore)
      .map((entry) => entry.document);

    // An inexact tie is a coin flip over which of the student's documents
    // gets its saved quiz replaced. Asking costs one message; guessing wrong
    // costs them a quiz and its attempt history.
    if (best.length > 1 && bestScore < 3 && !attached) {
      return { kind: "tied", documents: best };
    }

    if (best[0]) {
      return { kind: "picked", document: best[0] };
    }
  }

  return attached ? { kind: "picked", document: attached } : { kind: "none" };
}

/**
 * Which document the requested quiz should be written from.
 *
 * The conversation's own document wins by default — "quiz me" after ten
 * messages about a PDF means that PDF, and the student should not have to
 * name it again. A topic that names a *different* document overrides it,
 * because that is an explicit instruction rather than an inference.
 */
export async function resolveChatQuizTarget(input: {
  userId: string;
  intent: QuizIntent;
  groundedDocument: QuizGenerationDocument | null;
}): Promise<ChatQuizTarget> {
  const { groundedDocument, intent, userId } = input;
  const topic = intent.topic;

  if (topic) {
    const candidates = await prisma.document.findMany({
      where: {
        userId,
      },
      orderBy: {
        updatedAt: "desc",
      },
      select: {
        id: true,
        title: true,
      },
    });

    const pick = pickQuizDocument(candidates, {
      topic,
      attachedId: groundedDocument?.id ?? null,
    });

    if (pick.kind === "tied") {
      return {
        kind: "unavailable",
        document: null,
        reply: [
          `More than one of your documents could be what you mean by "${topic}":`,
          "",
          ...pick.documents
            .slice(0, MAX_LISTED_MATCHES)
            .map((document) => `- [${document.title}](/documents/${document.id})`),
          "",
          "Tell me which one and I'll build the quiz from it.",
        ].join("\n"),
      };
    }

    if (pick.kind === "picked" && pick.document.id !== groundedDocument?.id) {
      const document = await prisma.document.findFirst({
        where: {
          id: pick.document.id,
          userId,
        },
        select: quizGenerationDocumentSelect,
      });

      if (document) {
        return resolveDocumentTarget(document);
      }
    }
  }

  if (groundedDocument) {
    return resolveDocumentTarget(groundedDocument);
  }

  return {
    kind: "unavailable",
    document: null,
    reply: await buildNoSourceReply(userId),
  };
}

/** The document as a target, or why it can't be quizzed. */
export function resolveDocumentTarget(
  document: QuizGenerationDocument,
): ChatQuizTarget {
  const blocker = getQuizSourceBlocker(document);

  if (blocker) {
    return {
      kind: "unavailable",
      document,
      reply: `I can't build a quiz from "${document.title}" yet — ${blocker
        .charAt(0)
        .toLowerCase()}${blocker.slice(1)}`,
    };
  }

  return { kind: "document", document };
}

function buildCreatedReply(input: {
  documentTitle: string;
  questionCount: number;
  intent: QuizIntent;
  regenerated: boolean;
}) {
  const difficulty =
    input.intent.difficulty === "hard"
      ? " It leans on application rather than recall, as you asked."
      : input.intent.difficulty === "easy"
        ? " I kept it to the core definitions, as you asked."
        : "";

  // A topic that merely named the document is already in the sentence —
  // "your quiz on Chemistry - Chapter 4 focused on Chemistry - Chapter 4"
  // is what repeating it here would produce.
  const namedTheDocument =
    input.intent.topic
      ? scoreTitleMatch(input.documentTitle, input.intent.topic) > 0
      : false;

  const topic =
    input.intent.topic && !namedTheDocument
      ? ` focused on ${input.intent.topic}`
      : "";

  // Only against a number the student gave: they didn't ask for the usual 10.
  const short = shortSetLine(input.questionCount, input.intent.questionCount);

  return [
    `Your quiz on **${input.documentTitle}** is ready — ${input.questionCount} ${
      input.questionCount === 1 ? "question" : "questions"
    }${topic}.${difficulty}`,
    short ? `\n${short}` : "",
    input.regenerated
      ? "\nIt replaced the quiz that was saved on that document, along with its earlier scores."
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** Another press of the same button saved its quiz first. */
class OfferTakenError extends PublicError {
  constructor() {
    super(QUIZ_OFFER_OUT_OF_DATE, "CONFLICT");
  }
}

/**
 * Generates the quiz an offer promised, saves it, and turns the offer into the
 * reply that announces it.
 *
 * The action is built from the saved row, so "created" is only ever
 * reported for a quiz that is genuinely in the database and reachable at
 * the returned route.
 */
export async function createChatQuiz(input: {
  userId: string;
  document: QuizGenerationDocument;
  intent: QuizIntent;
  /** The open offer, with its text as it was read. */
  offer: { messageId: string; content: string };
  /** The version of the saved quiz the student was warned about, if any. */
  warnedVersion: unknown;
  /** What its price was worked out for. */
  count: number;
  supabase: SupabaseClient;
  /** Grounding the caller has already built for this document. */
  source?: AiDocumentContext | undefined;
}): Promise<ChatQuizOutcome> {
  const { offer } = input;
  let content = "";
  let saved: Awaited<ReturnType<typeof generateAndSaveDocumentQuiz>>;

  try {
    saved = await generateAndSaveDocumentQuiz({
      userId: input.userId,
      document: input.document,
      supabase: input.supabase,
      count: input.count,
      preferences: input.intent,
      source: input.source,
      beforeSave: (tx) => assertWarnedAbout(tx, input.document.id, input.warnedVersion),
      onSave: async (tx, quiz) => {
        content = buildCreatedReply({
          documentTitle: input.document.title,
          questionCount: quiz.questionCount,
          intent: input.intent,
          regenerated: quiz.regenerated,
        });

        // Only while it is still the open offer. No lock is held while the AI
        // writes, so two presses can both get here: the second waits for the
        // first one's row, matches nothing, and its quiz is rolled back.
        const { count } = await tx.chatMessage.updateMany({
          where: {
            id: offer.messageId,
            content: offer.content,
            provider: null,
            model: null,
            quizSetId: null,
          },
          data: {
            content,
            provider: quiz.provider,
            model: quiz.model,
            degradedGrounding: quiz.degradedGrounding,
            quizSetId: quiz.quizSetId,
          },
        });

        if (count !== 1) {
          throw new OfferTakenError();
        }
      },
    });
  } catch (error) {
    // A refusal, not a failed quiz, so "try again in a moment" would be wrong.
    if (isUsageLimitError(error)) {
      throw error;
    }

    if (error instanceof QuizChangedError) {
      return { status: "changed" };
    }

    // Already a whole message, with its own advice on when to come back.
    if (error instanceof ProviderChainError || error instanceof OfferTakenError || isOutOfTime(error)) {
      return { status: "failed", reason: error.message };
    }

    const reason = getErrorMessage(
      error,
      "the quiz generator did not respond",
      "study-partner quiz generation",
    );

    return {
      status: "failed",
      reason: `I couldn't create that quiz — ${reason
        .charAt(0)
        .toLowerCase()}${reason.slice(1)}\n\nNothing was saved, so try again in a moment.`,
    };
  }

  // Deliberately outside the try above. The quiz is already written by this
  // point, so a cache-revalidation problem must never be reported back as a
  // quiz that does not exist. A throw from here would do that, and leave the
  // saved quiz uncharged.
  try {
    revalidateQuizRoutes(input.document.id);
    revalidatePath("/study-partner");
  } catch (error) {
    reportInternalError(error, "study-partner quiz revalidation");
  }

  return {
    status: "created",
    reply: {
      content,
      quiz: {
        quizSetId: saved.quizSetId,
        title: saved.title,
        questionCount: saved.questionCount,
        sourceLabel: input.document.title,
        sourceKind: "document",
        href: buildQuizHref(saved.quizSetId),
      },
      provider: saved.provider,
      model: saved.model,
      degradedGrounding: saved.degradedGrounding,
    },
  };
}
