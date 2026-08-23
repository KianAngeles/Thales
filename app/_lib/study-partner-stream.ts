import type { QuizChatAction } from "@/app/_lib/quiz-chat-action";

// The reply endpoint streams newline-delimited JSON. Both the full Study
// Partner workspace and the floating widget read it, so the wire format is
// parsed in exactly one place.
//
// Events are additive: a surface switches on the types it knows and ignores
// the rest, so `quiz_pending` and `quiz_created` reach the workspace without
// anything else having to change to keep working.

export type StudyPartnerStreamEvent =
  | { type: "chunk"; text: string }
  | { type: "meta"; provider: string; model: string; degradedGrounding: boolean }
  // A quiz is being generated for this turn. Arrives before any text,
  // because generation takes long enough that silence reads as failure.
  | { type: "quiz_pending"; documentTitle: string | null }
  // The quiz exists and is saved. Never emitted otherwise, so the action the
  // client renders from it can always be started.
  | { type: "quiz_created"; quiz: QuizChatAction }
  | {
      type: "done";
      sessionId: string;
      sessionTitle: string;
      documentId: string | null;
      documentTitle: string | null;
    }
  | { type: "error"; message: string };

export type SendStudyPartnerMessageInput = {
  message: string;
  sessionId?: string;
  documentId?: string;
  surface?: "WORKSPACE" | "WIDGET";
  signal?: AbortSignal;
};

/**
 * Posts a message and yields each event as it arrives. An `error` event is
 * thrown rather than yielded, so callers only handle the happy path.
 */
/** The request was refused because nobody is signed in, or onboarding is incomplete. */
export class StudyPartnerAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StudyPartnerAuthError";
  }
}

export async function* streamStudyPartnerMessage({
  message,
  sessionId = "",
  documentId,
  surface,
  signal,
}: SendStudyPartnerMessageInput): AsyncGenerator<
  Exclude<StudyPartnerStreamEvent, { type: "error" }>,
  void,
  void
> {
  const response = await fetch("/api/study-partner/messages", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ message, sessionId, documentId, surface }),
    signal,
  });

  if (!response.ok || !response.body) {
    const payload = (await response.json().catch(() => null)) as {
      message?: string;
    } | null;

    // Typed rather than left to a string match on the message. This fires even
    // when the client thinks it is signed in — a refresh token can die while
    // the tab sits open, so the pre-send gate passes and only the request
    // finds out.
    if (response.status === 401 || response.status === 403) {
      throw new StudyPartnerAuthError(payload?.message ?? "Sign in to continue.");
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
        throw new Error(event.message);
      }

      yield event;
    }
  }
}
