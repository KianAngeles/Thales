import { agreeFirstMessage, inviteOnlyMessage } from "@/src/features/auth/domain/notices";
import { conversationNotFoundMessage } from "@/src/features/study-partner/domain/message";
import type { QuizChatAction } from "@/src/features/study-partner/domain/quiz-chat-action";
import type { QuizOffer, ReplacedQuiz } from "@/src/features/study-partner/domain/quiz-offer";
import type { UsageSnapshot } from "@/src/features/usage/domain/types";

// The reply endpoint streams newline-delimited JSON. Both the full Study
// Partner workspace and the floating widget read it, so the wire format is
// parsed in exactly one place.
//
// Events are additive: a surface switches on the types it knows and ignores
// the rest.

export type StudyPartnerStreamEvent =
  | { type: "chunk"; text: string }
  | { type: "meta"; provider: string; model: string; degradedGrounding: boolean }
  // The reply is an offer to make a quiz, and this is what its button needs.
  | { type: "quiz_offer"; offer: QuizOffer }
  // An accepted offer's quiz is being generated. Sent at once, so the
  // connection isn't silent while it is written.
  | { type: "quiz_pending"; documentTitle: string | null }
  // The quiz exists and is saved. Never emitted otherwise, so the action the
  // client renders from it can always be started.
  | { type: "quiz_created"; quiz: QuizChatAction }
  // The turn is paid for. Sent last, so the bar moves without the client
  // having to ask for it.
  | { type: "usage"; usage: UsageSnapshot }
  | {
      type: "done";
      sessionId: string;
      /** The saved reply's id. Without it, the reply can't be reported. */
      messageId?: string;
      sessionTitle: string;
      documentId: string | null;
      documentTitle: string | null;
    }
  // With `replaces`, an offer refused for a quiz its button didn't warn about.
  | { type: "error"; message: string; replaces?: ReplacedQuiz };

export type SendStudyPartnerMessageInput = {
  message: string;
  sessionId?: string;
  documentId?: string;
  surface?: "WORKSPACE" | "WIDGET";
  signal?: AbortSignal;
};

/** The request was refused, and signing in again is the way on. */
export class StudyPartnerAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StudyPartnerAuthError";
  }
}

/** The chat was deleted while it was open. A message without it starts a new one. */
export class StudyPartnerChatGoneError extends Error {}

/** The daily AI allowance is spent. Carries the snapshot that says so. */
export class StudyPartnerLimitError extends Error {
  readonly usage: UsageSnapshot | null;

  constructor(message: string, usage: UsageSnapshot | null) {
    super(message);
    this.name = "StudyPartnerLimitError";
    this.usage = usage;
  }
}

/** A quiz offer that can't be accepted as it was shown. Nothing ran. */
export class QuizOfferRefusedError extends Error {
  /** The new price, when that is the reason. */
  readonly quote: number | undefined;
  /** The saved quiz to warn about, when that is the reason. */
  readonly replaces: ReplacedQuiz | undefined;
  /** It can never be accepted, so the message replaces the button. */
  readonly closed: boolean;

  constructor(
    message: string,
    { quote, replaces, closed = false }: { quote?: number; replaces?: ReplacedQuiz; closed?: boolean },
  ) {
    super(message);
    this.name = "QuizOfferRefusedError";
    this.quote = quote;
    this.replaces = replaces;
    this.closed = closed;
  }
}

/**
 * Posts a message and yields each event as it arrives. An `error` event is
 * thrown rather than yielded, so callers only handle the happy path.
 */
export function streamStudyPartnerMessage({
  message,
  sessionId = "",
  documentId,
  surface,
  signal,
}: SendStudyPartnerMessageInput) {
  return postForEvents({ message, sessionId, documentId, surface }, signal);
}

export type AcceptedQuizReply = {
  content: string;
  provider: string | null;
  model: string | null;
  degradedGrounding: boolean;
  quiz: QuizChatAction;
};

/** Presses the button under a quiz offer, and returns the reply it became. */
export async function acceptQuizOffer({
  messageId,
  quotedCredits,
  replacedQuiz,
  onUsage,
}: {
  messageId: string;
  /** The price on the button. The server refuses to spend more. */
  quotedCredits: number;
  /** The version of the saved quiz the student was warned about, if any. */
  replacedQuiz: string | undefined;
  onUsage: (usage: UsageSnapshot) => void;
}): Promise<AcceptedQuizReply> {
  const reply: Omit<AcceptedQuizReply, "quiz"> = {
    content: "", provider: null, model: null, degradedGrounding: false,
  };
  let quiz: QuizChatAction | null = null;

  try {
    for await (const event of postForEvents({ acceptQuizOffer: messageId, quotedCredits, replacedQuiz })) {
      if (event.type === "meta") {
        reply.provider = event.provider;
        reply.model = event.model;
        reply.degradedGrounding = event.degradedGrounding;
      } else if (event.type === "chunk") {
        reply.content += event.text;
      } else if (event.type === "quiz_created") {
        quiz = event.quiz;
      } else if (event.type === "usage") {
        onUsage(event.usage);
      }
    }
  } catch (error) {
    // `fetch` and its reader throw a TypeError when the network goes away.
    if (!(error instanceof TypeError)) {
      throw error;
    }
  }

  if (!quiz) {
    // The server carries on without the browser. Pressing again is safe: an
    // offer that got its quiz shows it and charges nothing.
    throw new Error("The connection was lost. Reload to see if your quiz was made.");
  }

  return { ...reply, quiz };
}

async function* postForEvents(
  body: Record<string, unknown>,
  signal?: AbortSignal,
): AsyncGenerator<Exclude<StudyPartnerStreamEvent, { type: "error" }>, void, void> {
  const response = await fetch("/api/study-partner/messages", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });

  if (!response.ok || !response.body) {
    const payload = (await response.json().catch(() => null)) as {
      message?: string;
      usage?: UsageSnapshot;
      quote?: number;
      replaces?: ReplacedQuiz;
      closed?: boolean;
    } | null;

    if (payload?.message && (payload.closed || payload.quote !== undefined || payload.replaces)) {
      throw new QuizOfferRefusedError(payload.message, payload);
    }

    // A removed student, or one who must agree to the terms, is still signed in,
    // so signing in again wouldn't help. The messages are the server's own.
    if (response.status === 403 && (payload?.message === inviteOnlyMessage || payload?.message === agreeFirstMessage)) {
      throw new Error(payload.message);
    }

    // Typed rather than left to a string match on the message. This fires even
    // when the client thinks it is signed in — a refresh token can die while
    // the tab sits open, so the pre-send gate passes and only the request
    // finds out.
    if (response.status === 401 || response.status === 403) {
      throw new StudyPartnerAuthError(payload?.message ?? "Sign in to continue.");
    }

    if (response.status === 404 && payload?.message === conversationNotFoundMessage) {
      throw new StudyPartnerChatGoneError(payload.message);
    }

    // Typed for the same reason as the auth case: the composer disables
    // itself at the limit, but a tab left open can cross it between
    // renders, so only the request finds out.
    if (response.status === 429) {
      throw new StudyPartnerLimitError(
        payload?.message ?? "You have used your daily AI allowance.",
        payload?.usage ?? null,
      );
    }

    throw new Error(
      payload?.message ?? "Study partner reply failed. Try again in a moment.",
    );
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();

    if (done) {
      break;
    }

    buffer += decoder.decode(value, { stream: true });

    let newlineIndex = buffer.indexOf("\n");

    while (newlineIndex !== -1) {
      const line = buffer.slice(0, newlineIndex).trim();
      buffer = buffer.slice(newlineIndex + 1);
      newlineIndex = buffer.indexOf("\n");

      if (!line) {
        continue;
      }

      const event = JSON.parse(line) as StudyPartnerStreamEvent;

      if (event.type === "error") {
        throw event.replaces
          ? new QuizOfferRefusedError(event.message, event)
          : new Error(event.message);
      }

      yield event;
    }
  }
}
