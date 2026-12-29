import "server-only";

import { ChatMessageRole, ChatSessionMode, UsageFeature } from "@prisma/client";
import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import {
  parseQuotedCredits,
  PRICE_CHANGED_MESSAGE,
} from "@/src/features/documents/domain/study-set-size";
import { buildDocumentGroundingContext } from "@/src/features/documents/server/grounding";
import {
  QUIZ_OFFER_OUT_OF_DATE,
  QUIZ_OFFER_QUIZ_CHANGED,
  readOpenQuizOffer,
  type ReplacedQuiz,
} from "@/src/features/study-partner/domain/quiz-offer";
import { isAnyChatProviderConfigured } from "@/src/features/study-partner/server/chain";
import { createChatQuiz, type ChatQuizReply } from "@/src/features/study-partner/server/quiz";
import {
  priceQuizOffer,
  resolveOfferDocument,
} from "@/src/features/study-partner/server/quiz-offer";
import { isUnwarned, readReplacedQuizzes } from "@/src/features/study-partner/server/replaced-quiz";
import {
  chatMessageQuizSelect,
  mostRecentMessageFirst,
  notExpiredWidgetSession,
  toQuizChatAction,
} from "@/src/features/study-partner/server/sessions";
import { studySourceSize } from "@/src/features/usage/domain/estimates";
import { beginMeteredTurn, isUsageLimitError } from "@/src/features/usage/server/meter";
import { isOutOfTime } from "@/src/lib/ai/job-deadline";
import { aiNotSetUp } from "@/src/lib/ai/provider-errors";
import { needsGemini } from "@/src/lib/ai/turn-attempts";
import { prisma } from "@/src/lib/db/client";
import { getErrorMessage } from "@/src/lib/errors";

// The button under a quiz offer. The browser sends which offer and the price
// it showed, and which saved quiz it warned about. Everything else is read again
// here, and what the browser sends can only stop the quiz.

const streamHeaders = {
  "content-type": "application/x-ndjson; charset=utf-8",
  "cache-control": "no-cache, no-transform",
};

function encodeLine(payload: Record<string, unknown>) {
  return new TextEncoder().encode(`${JSON.stringify(payload)}\n`);
}

function findReply(userId: string, messageId: string) {
  return prisma.chatMessage.findFirst({
    where: {
      id: messageId,
      role: ChatMessageRole.ASSISTANT,
      // An expired widget chat can be deleted while the quiz is written, which
      // would throw the quiz away.
      session: { userId, mode: { not: ChatSessionMode.RESEARCH }, ...notExpiredWidgetSession() },
    },
    select: {
      id: true,
      role: true,
      content: true,
      provider: true,
      model: true,
      degradedGrounding: true,
      createdAt: true,
      sessionId: true,
      quizSet: { select: chatMessageQuizSelect },
    },
  });
}

type SavedReply = NonNullable<Awaited<ReturnType<typeof findReply>>>;

/** The quiz this reply already has, or null while it has none. */
function madeReply(reply: SavedReply | null): ChatQuizReply | null {
  const quiz = reply && toQuizChatAction(reply.quizSet);

  return quiz
    ? {
        content: reply.content,
        quiz,
        provider: reply.provider,
        model: reply.model,
        degradedGrounding: reply.degradedGrounding,
      }
    : null;
}

function replyEvents(reply: ChatQuizReply): Array<Record<string, unknown>> {
  return [
    {
      type: "meta",
      provider: reply.provider,
      model: reply.model,
      degradedGrounding: reply.degradedGrounding,
    },
    { type: "chunk", text: reply.content },
    { type: "quiz_created", quiz: reply.quiz },
  ];
}

/** The quiz another press already made. Showing it runs nothing. */
function alreadyMade(reply: ChatQuizReply) {
  return new Response(
    replyEvents(reply).map((event) => `${JSON.stringify(event)}\n`).join(""),
    { headers: streamHeaders },
  );
}

function closed(message: string, status: 404 | 409) {
  return NextResponse.json({ message, closed: true }, { status });
}

export async function acceptQuizOffer(input: {
  user: { id: string; timeZone: string | null };
  supabase: SupabaseClient;
  /** When the request began. */
  startedAt: number;
  /** All three straight from the request body. */
  messageId: unknown;
  quotedCredits: unknown;
  /** The version of the saved quiz in the warning beside the button, if any. */
  replacedQuiz: unknown;
}): Promise<Response> {
  const { supabase, user } = input;
  const messageId = typeof input.messageId === "string" ? input.messageId.trim() : "";
  const reply = messageId ? await findReply(user.id, messageId) : null;
  const made = madeReply(reply);

  // Pressed in a tab that hadn't seen the quiz yet.
  if (made) {
    return alreadyMade(made);
  }

  const before = reply
    ? await prisma.chatMessage.findFirst({
        where: {
          sessionId: reply.sessionId,
          OR: [
            { createdAt: { lt: reply.createdAt } },
            { createdAt: reply.createdAt, id: { lt: reply.id } },
          ],
        },
        orderBy: mostRecentMessageFirst,
        select: {
          role: true,
          content: true,
          attachedDocumentId: true,
          attachedDocumentTitle: true,
        },
      })
    : null;
  const offer = reply && readOpenQuizOffer({ ...reply, hasQuiz: false }, before);

  // The same answer for a reply that isn't an offer and one that isn't theirs.
  if (!offer) {
    return closed(QUIZ_OFFER_OUT_OF_DATE, 404);
  }

  if (!isAnyChatProviderConfigured()) {
    return NextResponse.json({ message: aiNotSetUp("study-partner").message }, { status: 503 });
  }

  const resolved = await resolveOfferDocument(user.id, offer);

  if ("closed" in resolved) {
    return closed(resolved.closed, 409);
  }

  const { document } = resolved;
  const source = await buildDocumentGroundingContext(document, supabase);
  const { count, estimate } = priceQuizOffer(studySourceSize([source]), offer.questions);

  const replaces = (await readReplacedQuizzes([document.id])).get(document.id);
  const unwarned = isUnwarned(replaces, input.replacedQuiz);

  if (estimate.credits > parseQuotedCredits(String(input.quotedCredits))) {
    return NextResponse.json(
      { message: PRICE_CHANGED_MESSAGE, quote: estimate.credits, ...(unwarned && { replaces }) },
      { status: 409 },
    );
  }

  if (unwarned) {
    // It can be this offer's own quiz, from a press that finished just now.
    const madeNow = madeReply(await findReply(user.id, messageId));

    return madeNow
      ? alreadyMade(madeNow)
      : NextResponse.json({ message: QUIZ_OFFER_QUIZ_CHANGED, replaces }, { status: 409 });
  }

  let turn: Awaited<ReturnType<typeof beginMeteredTurn>>;

  try {
    turn = await beginMeteredTurn({
      userId: user.id,
      timeZone: user.timeZone,
      startedAt: input.startedAt,
      feature: UsageFeature.QUIZ,
      estimate,
      storeChargedCredits: true,
      needsGemini: needsGemini(source),
    });
  } catch (error) {
    if (isUsageLimitError(error)) {
      return NextResponse.json(
        { message: error.message, usage: error.snapshot },
        { status: 429 },
      );
    }

    if (isOutOfTime(error)) {
      return NextResponse.json({ message: error.message }, { status: 503 });
    }

    throw error;
  }

  // A student who closes the page still gets the quiz, saved on the reply.
  let connected = true;
  const stream = new ReadableStream<Uint8Array>({
    cancel() {
      connected = false;
    },
    async start(controller) {
      function emit(event: Record<string, unknown>) {
        if (connected) {
          controller.enqueue(encodeLine(event));
        }
      }

      // First, because a quiz takes long enough to write that a silent
      // connection could be dropped.
      emit({ type: "quiz_pending", documentTitle: document.title });

      await turn.run(async () => {
        let created = false;
        let failure: { message: string; replaces?: ReplacedQuiz } | null = null;

        try {
          const outcome = await createChatQuiz({
            userId: user.id,
            document,
            intent: offer.intent,
            offer: { messageId, content: reply.content },
            warnedVersion: input.replacedQuiz,
            count,
            supabase,
            source,
          });

          created = outcome.status === "created";

          // Another press can have made this offer's quiz first, and then that
          // is the one to show.
          const shown =
            outcome.status === "created"
              ? outcome.reply
              : madeReply(await findReply(user.id, messageId));

          if (shown) {
            replyEvents(shown).forEach(emit);
          } else if (outcome.status === "failed") {
            failure = { message: outcome.reason };
          } else {
            const now = (await readReplacedQuizzes([document.id])).get(document.id);
            failure = { message: QUIZ_OFFER_QUIZ_CHANGED, ...(now && { replaces: now }) };
          }
        } catch (error) {
          failure = {
            message: getErrorMessage(
              error,
              "That quiz couldn't be made. Try again in a moment.",
              "study-partner quiz offer",
            ),
          };
        }

        try {
          // Nothing made means nothing charged. The requests still count.
          emit({ type: "usage", usage: await turn.settle({ waive: !created }) });
        } catch (error) {
          console.error("[study-partner] could not report usage:", error);
        }

        // Last, because the browser stops reading at an error.
        if (failure) {
          emit({ type: "error", ...failure });
        }

        if (connected) {
          controller.close();
        }
      });
    },
  });

  return new Response(stream, { headers: streamHeaders });
}
