"use client";

import { useRouter } from "next/navigation";
import { useId, useMemo, useRef, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { useSignInPrompt } from "@/src/features/auth/ui/sign-in-prompt";
import {
  FormMessage,
  PricedSubmitButton,
  restoreFocus,
} from "@/src/features/documents/ui/priced-form";
import { replacedQuizWarning } from "@/src/features/documents/ui/replace-study-set-dialog";
import type {
  ClosedQuizOffer,
  QuizOffer,
  ReplacedQuiz,
} from "@/src/features/study-partner/domain/quiz-offer";
import {
  acceptQuizOffer,
  QuizOfferRefusedError,
  StudyPartnerAuthError,
  StudyPartnerLimitError,
  type AcceptedQuizReply,
} from "@/src/features/study-partner/ui/stream";
import { useUsage } from "@/src/features/usage/ui/usage-context";

// The button under a quiz offer, for the full page and the small window.
//
// What became of an offer is kept outside React, by the offer's own id. A
// quiz takes up to a minute, and in that time the student can close the
// window, open another chat or leave the page: coming back must show the quiz
// or that it is still being made, not a button that can be pressed again.

type OfferState = {
  pending?: boolean;
  /** Why the last press made nothing. */
  message?: string;
  /** Why it can't be used any more, and the offer that was refused. */
  closed?: { message: string; insteadOf: QuizOffer };
  /** The newer price, and the one on the page that it replaces. */
  quote?: { credits: number; insteadOf: number };
  /** The quiz to warn about now, and the version the page warned about. */
  replaces?: { quiz: ReplacedQuiz; insteadOf: string | undefined };
  made?: AcceptedQuizReply;
};

type OfferStates = Readonly<Record<string, OfferState>>;

const noStates: OfferStates = {};
let states = noStates;
const listeners = new Set<() => void>();

function setOffer(messageId: string, state: OfferState) {
  states = { ...states, [messageId]: state };
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

function useOfferStates() {
  return useSyncExternalStore(subscribe, () => states, () => noStates);
}

/** The thread with every offer whose quiz was just made turned into its reply. */
export function useMadeQuizzes<
  Message extends { quizOffer?: QuizOffer | ClosedQuizOffer | null },
>(messages: Message[]): Message[] {
  const offers = useOfferStates();

  return useMemo(() => {
    const madeFrom = ({ quizOffer }: Message) => quizOffer && offers[quizOffer.messageId]?.made;

    // The same list while nothing was made: threads scroll when it changes.
    return messages.some(madeFrom)
      ? messages.map((message) => {
          const made = madeFrom(message);

          return made ? { ...message, ...made, quizOffer: null } : message;
        })
      : messages;
  }, [messages, offers]);
}

/** An offer's sentence. A title is shown as typed, so nothing in it is Markdown. */
export function QuizOfferText({ content }: { content: string }) {
  return <p className="whitespace-pre-wrap break-words">{content}</p>;
}

/**
 * Tells screen readers about a quiz that was just made, for a thread that isn't
 * a live region itself. Render it before there is anything to say.
 */
export function MadeQuizAnnouncements({
  messages,
}: {
  messages: Array<{ quizOffer?: QuizOffer | ClosedQuizOffer | null }>;
}) {
  const offers = useOfferStates();

  return (
    <div aria-live="polite" className="sr-only">
      {messages.map(({ quizOffer }) => {
        const quiz = quizOffer && offers[quizOffer.messageId]?.made?.quiz;

        return quiz ? (
          <p key={quizOffer.messageId}>{`Quiz ready: ${quiz.sourceLabel ?? quiz.title}.`}</p>
        ) : null;
      })}
    </div>
  );
}

export function QuizOfferAction({
  offer,
  compact = false,
}: {
  offer: QuizOffer | ClosedQuizOffer;
  /** The floating helper is ~380px wide, so it gets a tighter version. */
  compact?: boolean;
}) {
  const router = useRouter();
  const { requireAuth, promptSignIn } = useSignInPrompt();
  const { usage, applyUsage } = useUsage();
  const { messageId } = offer;
  const state = useOfferStates()[messageId] ?? {};
  const warningId = useId();
  const root = useRef<HTMLDivElement>(null);
  // By the offer itself, not its price: one the server sends later is newer
  // than the refusal, even when nothing in it changed.
  const refused = state.closed?.insteadOf === offer ? state.closed.message : undefined;
  const spacing = compact ? "mt-3" : "mt-4";

  if (refused || "closed" in offer) {
    return (
      <p
        // Announced only when it is the answer to a press.
        role={refused ? "alert" : undefined}
        className={`${spacing} text-ui text-muted`}
      >
        {refused ?? ("closed" in offer ? offer.closed : null)}
      </p>
    );
  }

  const quote = state.quote?.insteadOf === offer.credits ? state.quote : undefined;
  const price = quote?.credits ?? offer.credits;
  const pageOffer = offer;
  const newer = state.replaces?.insteadOf === offer.replaces?.version ? state.replaces : undefined;
  const replaced = newer?.quiz ?? offer.replaces;
  const warning = replaced ? replacedQuizWarning(replaced) : null;

  async function accept() {
    // Read from the store, not from this render: two quick presses share one.
    if (states[messageId]?.pending || !requireAuth()) {
      return;
    }

    // Asked now: the button is disabled while it runs, which drops its focus.
    const hadFocus = root.current?.contains(document.activeElement) ?? false;

    setOffer(messageId, { pending: true, quote, replaces: newer });

    try {
      const made = await acceptQuizOffer({
        messageId,
        quotedCredits: price,
        replacedQuiz: replaced?.version,
        onUsage: applyUsage,
      });

      // The reply stays when the button in it goes. Null if the student left.
      const reply = root.current?.parentElement;

      flushSync(() => setOffer(messageId, { made }));

      if (hadFocus && reply) {
        restoreFocus(reply.querySelector<HTMLElement>("[data-start-quiz]"));
      }

      // What the rest of the page says this document already has.
      router.refresh();
    } catch (error) {
      if (error instanceof StudyPartnerAuthError) {
        setOffer(messageId, { quote, replaces: newer });
        promptSignIn("Your session ended. Sign in again to keep chatting.");
        return;
      }

      if (error instanceof StudyPartnerLimitError && error.usage) {
        applyUsage(error.usage);
      }

      if (error instanceof QuizOfferRefusedError && error.closed) {
        setOffer(messageId, { closed: { message: error.message, insteadOf: pageOffer } });
        return;
      }

      setOffer(messageId, {
        quote:
          error instanceof QuizOfferRefusedError && error.quote !== undefined
            ? { credits: error.quote, insteadOf: pageOffer.credits }
            : quote,
        replaces:
          error instanceof QuizOfferRefusedError && error.replaces
            ? { quiz: error.replaces, insteadOf: pageOffer.replaces?.version }
            : newer,
        message:
          error instanceof Error
            ? error.message
            : "That quiz couldn't be made. Try again in a moment.",
      });
    }
  }

  return (
    <div ref={root} className={`${spacing} flex max-w-full flex-col items-start gap-2`}>
      {warning ? (
        <p id={warningId} className="rounded-panel border border-warning/45 px-3 py-2 text-ui text-warning">
          {warning}
        </p>
      ) : null}
      <PricedSubmitButton
        form={{ pending: state.pending ?? false, price }}
        label="Make quiz"
        pendingLabel="Making your quiz…"
        size={compact ? "sm" : "md"}
        creditsLeft={usage?.remainingCredits}
        describedBy={warning ? warningId : undefined}
        onClick={() => void accept()}
      />
      <FormMessage>{state.message}</FormMessage>
    </div>
  );
}
