import "server-only";

import type { DocumentExtractionStatus } from "@prisma/client";
import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveDocumentExtraction } from "@/src/features/documents/server/grounding";
import { limitStudySetCount } from "@/src/features/documents/domain/study-set-size";
import {
  getQuizSourceBlocker,
  quizGenerationDocumentSelect,
  type QuizGenerationDocument,
} from "@/src/features/quizzes/server/generation";
import {
  DEFAULT_CHAT_QUIZ_QUESTIONS,
  type QuizIntent,
} from "@/src/features/study-partner/domain/quiz-intent";
import {
  buildQuizOffer,
  QUIZ_OFFER_DOCUMENT_GONE,
  QUIZ_OFFER_OUT_OF_DATE,
  readOpenQuizOffer,
  type ClosedQuizOffer,
  type OpenQuizOffer,
  type QuizOffer,
} from "@/src/features/study-partner/domain/quiz-offer";
import {
  pickQuizDocument,
  resolveChatQuizTarget,
  resolveDocumentTarget,
} from "@/src/features/study-partner/server/quiz";
import { readReplacedQuizzes } from "@/src/features/study-partner/server/replaced-quiz";
import {
  estimateStudySet,
  storedSourceSize,
  type StudySourceSize,
} from "@/src/features/usage/domain/estimates";
import { prisma } from "@/src/lib/db/client";

// Offering a quiz in chat, and finding the document of an offer again: when a
// thread is loaded, to price its button, and when the button is pressed. None
// of it asks an AI or takes a hold.

/**
 * The document an offer names, or why it can't be used any more.
 *
 * The title is all an offer keeps, so when several documents share it only the
 * one attached to the student's message is certain. For the same reason, an
 * offer for the attached document is never handed to another with its title.
 */
function findOfferedDocument(input: {
  title: string;
  /** What the student's request picks today. */
  picked: { id: string; title: string } | null;
  /** Every document of theirs with the offer's title. */
  sameTitle: string[];
  /** The one attached to the student's message, also when it is gone. */
  attached: { id: string; titleThen: string | null; titleNow: string | null } | null;
}): { id: string } | { closed: string } {
  const { attached, picked, sameTitle, title } = input;

  if (attached && attached.titleThen === title && attached.titleNow !== title) {
    return {
      closed: attached.titleNow === null ? QUIZ_OFFER_DOCUMENT_GONE : QUIZ_OFFER_OUT_OF_DATE,
    };
  }

  if (picked?.title !== title) {
    return { closed: QUIZ_OFFER_OUT_OF_DATE };
  }

  if (sameTitle.length > 1) {
    return attached && sameTitle.includes(attached.id)
      ? { id: attached.id }
      : { closed: QUIZ_OFFER_OUT_OF_DATE };
  }

  return { id: picked.id };
}

/** How many questions an offer gives today and what they can cost. */
export function priceQuizOffer(size: StudySourceSize, questions: number) {
  const count = limitStudySetCount(questions, size.readableWords);

  return { count, estimate: estimateStudySet({ size, kind: "quiz", count }) };
}

/** The document page's own size for a row, so the price is the same there. */
function rowSize(row: {
  title: string;
  content: string;
  summary: { content: string } | null;
  extractedText: string | null;
  extractionStatus: DocumentExtractionStatus;
  pageCount: number | null;
  fileSizeBytes: number | null;
  storageBucket: string | null;
  storagePath: string | null;
}) {
  return storedSourceSize({
    ...row,
    summary: row.summary?.content ?? null,
    hasPdf: Boolean(row.storageBucket && row.storagePath),
  });
}

function findSameTitle(userId: string, title: string) {
  return prisma.document
    .findMany({ where: { userId, title }, select: { id: true } })
    .then((documents) => documents.map(({ id }) => id));
}

/** What to answer a quiz request with: an offer, or why there is none. */
export async function proposeChatQuiz(input: {
  userId: string;
  intent: QuizIntent;
  attachedDocument: QuizGenerationDocument | null;
  supabase: SupabaseClient;
}): Promise<{ content: string; offer: Omit<QuizOffer, "messageId"> | null }> {
  const { attachedDocument, intent, userId } = input;
  let target = await resolveChatQuizTarget({
    userId,
    intent,
    groundedDocument: attachedDocument,
  });

  if (target.document) {
    const { title } = target.document;
    const found = findOfferedDocument({
      title,
      picked: target.document,
      sameTitle: await findSameTitle(userId, title),
      attached: attachedDocument && {
        id: attachedDocument.id,
        titleThen: attachedDocument.title,
        titleNow: attachedDocument.title,
      },
    });

    // An offer that would be refused the moment it is pressed is no offer.
    if ("closed" in found) {
      return {
        content: `You have more than one document called "${title}". Open the one you want and ask for the quiz there.`,
        offer: null,
      };
    }

    if (attachedDocument && found.id === attachedDocument.id) {
      target = resolveDocumentTarget(attachedDocument);
    }
  }

  if (target.kind === "unavailable") {
    return { content: target.reply, offer: null };
  }

  const { document } = target;
  // A PDF nobody has read yet is read now, as the quiz itself would do, or the
  // number offered could be more than its text allows.
  const size = rowSize({
    ...document,
    ...(await resolveDocumentExtraction(document, input.supabase)),
  });
  const { count, estimate } = priceQuizOffer(
    size,
    intent.questionCount ?? DEFAULT_CHAT_QUIZ_QUESTIONS,
  );
  const replaces = (await readReplacedQuizzes([document.id])).get(document.id);

  return {
    content: buildQuizOffer({ questions: count, title: document.title }),
    offer: {
      documentTitle: document.title,
      questions: count,
      credits: estimate.credits,
      ...(replaces && { replaces }),
    },
  };
}

/** The document to write an accepted offer's quiz from, picked again. */
export async function resolveOfferDocument(
  userId: string,
  offer: OpenQuizOffer,
): Promise<{ document: QuizGenerationDocument } | { closed: string }> {
  const { attachedDocumentId, attachedDocumentTitle, intent, title } = offer;
  const attached = attachedDocumentId
    ? await prisma.document.findFirst({
        where: { id: attachedDocumentId, userId },
        select: quizGenerationDocumentSelect,
      })
    : null;
  const [target, sameTitle] = await Promise.all([
    resolveChatQuizTarget({ userId, intent, groundedDocument: attached }),
    findSameTitle(userId, title),
  ]);
  const picked = target.document;
  const found = findOfferedDocument({
    title,
    picked,
    sameTitle,
    attached: attachedDocumentId
      ? {
          id: attachedDocumentId,
          titleThen: attachedDocumentTitle,
          titleNow: attached?.title ?? null,
        }
      : null,
  });

  if ("closed" in found) {
    return found;
  }

  const document = found.id === attached?.id ? attached : picked;

  return document && !getQuizSourceBlocker(document)
    ? { document }
    : { closed: QUIZ_OFFER_OUT_OF_DATE };
}

type ThreadMessage = {
  id: string;
  role: string;
  content: string;
  provider: string | null;
  model: string | null;
  attachedDocumentId: string | null;
  attachedDocumentTitle: string | null;
  quizSet: { id: string } | null;
};

/**
 * The offers still open in a thread, oldest message first, each with today's
 * price or why it can't be used.
 *
 * Titles are read once and texts once, however many offers there are, and
 * neither when there are none.
 */
export async function readThreadQuizOffers(
  userId: string,
  thread: ThreadMessage[],
): Promise<Map<string, QuizOffer | ClosedQuizOffer>> {
  const open = thread.flatMap((message, index) => {
    const offer = readOpenQuizOffer(
      { ...message, hasQuiz: message.quizSet !== null },
      thread[index - 1],
    );

    return offer ? [{ messageId: message.id, ...offer }] : [];
  });

  if (open.length === 0) {
    return new Map();
  }

  const documents = await prisma.document.findMany({
    where: { userId },
    orderBy: { updatedAt: "desc" },
    select: { id: true, title: true },
  });
  const found = open.map((offer) => {
    const pick = pickQuizDocument(documents, {
      topic: offer.intent.topic,
      attachedId: offer.attachedDocumentId,
    });

    return {
      offer,
      document: findOfferedDocument({
        title: offer.title,
        picked: pick.kind === "picked" ? pick.document : null,
        sameTitle: documents.filter(({ title }) => title === offer.title).map(({ id }) => id),
        attached: offer.attachedDocumentId
          ? {
              id: offer.attachedDocumentId,
              titleThen: offer.attachedDocumentTitle,
              titleNow: documents.find(({ id }) => id === offer.attachedDocumentId)?.title ?? null,
            }
          : null,
      }),
    };
  });
  const ids = found.flatMap(({ document }) => ("id" in document ? [document.id] : []));
  const [rows, replaced] = await Promise.all([
    ids.length > 0
      ? prisma.document.findMany({
          where: { userId, id: { in: ids } },
          select: quizGenerationDocumentSelect,
        })
      : [],
    // The ids come from the student's own documents above.
    readReplacedQuizzes(ids),
  ]);
  const rowById = new Map(rows.map((row) => [row.id, row]));

  return new Map<string, QuizOffer | ClosedQuizOffer>(
    found.map(({ offer: { messageId, questions, title }, document }) => {
      if ("closed" in document) {
        return [messageId, { messageId, closed: document.closed }];
      }

      const row = rowById.get(document.id);

      if (!row || getQuizSourceBlocker(row)) {
        return [messageId, { messageId, closed: QUIZ_OFFER_OUT_OF_DATE }];
      }

      const { count, estimate } = priceQuizOffer(rowSize(row), questions);
      const replaces = replaced.get(document.id);

      return [
        messageId,
        {
          messageId,
          documentTitle: title,
          questions: count,
          credits: estimate.credits,
          ...(replaces && { replaces }),
        },
      ];
    }),
  );
}
