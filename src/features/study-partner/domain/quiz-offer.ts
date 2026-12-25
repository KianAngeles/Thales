import {
  detectQuizIntent,
  MAX_QUIZ_QUESTIONS,
  MIN_QUIZ_QUESTIONS,
  type QuizIntent,
} from "@/src/features/study-partner/domain/quiz-intent";

// A quiz asked for in chat is offered first, with its price on a button.
//
// Nothing in the database marks a reply as an offer: its exact sentence does,
// with no AI named as its writer, no quiz, and a quiz request right before it.
// So the sentence is built and read back here and nowhere else.

/** The quiz a new one would replace, with the scores that go with it. */
export type ReplacedQuiz = {
  questions: number;
  attempts: number;
  /** Changes with the quiz and its scores. Sent back to say what was warned about. */
  version: string;
};

/** An offer that can be accepted, with what a click can cost today. */
export type QuizOffer = {
  messageId: string;
  documentTitle: string;
  /** How many would be made today: the offer's number, or fewer. */
  questions: number;
  credits: number;
  /** Left out when there is nothing to lose. Never part of the sentence. */
  replaces?: ReplacedQuiz;
};

/** An offer that can't be accepted any more, and the words to show instead. */
export type ClosedQuizOffer = { messageId: string; closed: string };

export const QUIZ_OFFER_OUT_OF_DATE = "This offer is out of date. Ask for the quiz again.";
/** Only for the document attached to the student's message. */
export const QUIZ_OFFER_DOCUMENT_GONE = "That document is gone, so this quiz can't be made.";
/** The offer still stands: it is shown again with the warning. */
export const QUIZ_OFFER_QUIZ_CHANGED =
  "This document now has a quiz or scores this would delete. Check the warning and try again.";

/**
 * Every wording ever used, newest first; offers are written with the first.
 *
 * Never remove or edit one: offers in saved chats are recognised by it. A new
 * wording goes at the top, with a saved example in
 * test/chat-quiz-offer-sentence.test.ts. The number comes before the title,
 * and nothing in a title can be mistaken for the rest, because the wording is
 * matched from both ends of the whole reply.
 */
export const QUIZ_OFFER_WORDINGS = [
  'I can make {questions} questions from "{title}".',
] as const;

type OfferWords = { questions: number; title: string };

function partsOf(wording: string) {
  const [before = "", between = "", after = ""] = wording.split(/\{questions\}|\{title\}/);

  return { before, between, after };
}

export function buildQuizOffer(
  { questions, title }: OfferWords,
  wording: string = QUIZ_OFFER_WORDINGS[0],
): string {
  const { before, between, after } = partsOf(wording);

  return `${before}${questions}${between}${title}${after}`;
}

/** The number and title in an offer, or null when the text is anything else. */
export function readQuizOffer(content: string): OfferWords | null {
  for (const wording of QUIZ_OFFER_WORDINGS) {
    const { before, between, after } = partsOf(wording);

    if (!content.startsWith(before)) {
      continue;
    }

    const rest = content.slice(before.length);
    const digits = /^[1-9]\d*/.exec(rest)?.[0] ?? "";
    const questions = Number(digits);
    const title = rest.slice(digits.length + between.length, rest.length - after.length);

    if (
      questions >= MIN_QUIZ_QUESTIONS &&
      questions <= MAX_QUIZ_QUESTIONS &&
      title &&
      // Built again rather than checked piece by piece: only the whole
      // sentence, and nothing around it, is an offer.
      buildQuizOffer({ questions, title }, wording) === content
    ) {
      return { questions, title };
    }
  }

  return null;
}

export type OpenQuizOffer = OfferWords & {
  /** Read from the student's own message, never from the browser. */
  intent: QuizIntent;
  attachedDocumentId: string | null;
  /** What it was called when the student asked. */
  attachedDocumentTitle: string | null;
};

/**
 * What a saved reply offers, or null when it is not an offer still open.
 *
 * `before` is the message right before it in the same chat. The caller leaves
 * out project chats, where nothing is ever offered.
 */
export function readOpenQuizOffer(
  reply: {
    role: string;
    content: string;
    provider: string | null;
    model: string | null;
    hasQuiz: boolean;
  },
  before: {
    role: string;
    content: string;
    attachedDocumentId: string | null;
    attachedDocumentTitle: string | null;
  } | null | undefined,
): OpenQuizOffer | null {
  if (
    reply.role !== "ASSISTANT" ||
    // An AI can write the same words. A used offer has both, also after its
    // quiz is deleted.
    reply.provider !== null ||
    reply.model !== null ||
    reply.hasQuiz ||
    before?.role !== "USER"
  ) {
    return null;
  }

  const words = readQuizOffer(reply.content);
  const intent = words && detectQuizIntent(before.content);

  return intent
    ? {
        ...words,
        intent,
        attachedDocumentId: before.attachedDocumentId,
        attachedDocumentTitle: before.attachedDocumentTitle,
      }
    : null;
}
