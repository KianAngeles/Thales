import { revalidatePath } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import {
  ChatMessageRole,
  AiProvider,
  ChatSessionMode,
  ChatSessionSurface,
  UsageFeature,
} from "@prisma/client";
import { requireApiUser } from "@/src/server/guards/require-api-user";
import {
  checkRateLimit,
  rateLimits,
  retryAfterSeconds,
} from "@/src/server/guards/rate-limit";
import { buildNavigationContext } from "@/src/features/study-partner/server/navigation-context";
import {
  generateChatTitle,
  isAnyChatProviderConfigured,
  streamStudyPartnerReply,
} from "@/src/features/study-partner/server/chain";
import { detectQuizIntent } from "@/src/features/study-partner/domain/quiz-intent";
import { buildDocumentGroundingContext } from "@/src/features/documents/server/grounding";
import { geminiChatModel } from "@/src/lib/ai/gemini/client";
import { readPreferences } from "@/src/features/settings/server/read";
import { prisma } from "@/src/lib/db/client";
import { quizGenerationDocumentSelect } from "@/src/features/quizzes/server/generation";
import { acceptQuizOffer } from "@/src/features/study-partner/server/accept-quiz-offer";
import { proposeChatQuiz } from "@/src/features/study-partner/server/quiz-offer";
import { estimateChatTurn } from "@/src/features/usage/domain/estimates";
import { needsGemini } from "@/src/lib/ai/turn-attempts";
import { beginMeteredTurn, isUsageLimitError } from "@/src/features/usage/server/meter";
import { buildSessionTitle } from "@/src/features/study-partner/domain/session-title";
import { keepWidgetSession } from "@/src/features/study-partner/server/sessions";
import { getErrorMessage } from "@/src/lib/errors";
import { conversationNotFoundMessage, studyPartnerHistoryMessages, validateStudyPartnerMessage } from "@/src/features/study-partner/domain/message";
import { readStudyPartnerRequestBody } from "@/src/features/study-partner/server/message-request";
import { aiNotSetUp } from "@/src/lib/ai/provider-errors";

const streamHeaders = {
  "content-type": "application/x-ndjson; charset=utf-8",
  "cache-control": "no-cache, no-transform",
};

function encodeLine(payload: Record<string, unknown>) {
  return new TextEncoder().encode(`${JSON.stringify(payload)}\n`);
}

type SavedReplyFields = {
  content: string;
  provider: AiProvider | null;
  model: string | null;
  degradedGrounding: boolean;
};

/** Saves the student's message and its reply together, in a new chat or an open one. */
async function saveTurn(input: {
  userId: string;
  sessionId: string | null;
  surface: ChatSessionSurface;
  title: string;
  message: string;
  document: { id: string; title: string } | null;
  reply: SavedReplyFields;
  /** Reads the saved reply's id back, which costs another query. */
  withReplyId?: boolean;
}) {
  const { document, reply } = input;
  const data = {
    title: input.title,
    mode: document ? ChatSessionMode.DOCUMENT : ChatSessionMode.GENERAL,
    documentId: document?.id ?? null,
    messages: {
      create: [
        {
          role: ChatMessageRole.USER,
          content: input.message,
          attachedDocumentId: document?.id ?? null,
          attachedDocumentTitle: document?.title ?? null,
        },
        { role: ChatMessageRole.ASSISTANT, ...reply },
      ],
    },
  };
  const select = {
    id: true,
    messages: input.withReplyId
      ? {
          where: { role: ChatMessageRole.ASSISTANT, content: reply.content },
          orderBy: [{ createdAt: "desc" as const }, { id: "desc" as const }],
          take: 1,
          select: { id: true },
        }
      : false,
  };
  const saved = input.sessionId
    ? await prisma.chatSession.update({ where: { id: input.sessionId }, data, select })
    : await prisma.chatSession.create({
        data: { ...data, userId: input.userId, surface: input.surface },
        select,
      });

  return { sessionId: saved.id, replyId: saved.messages?.[0]?.id ?? null };
}

export async function POST(request: NextRequest) {
  const auth = await requireApiUser(request, { mode: "json" });

  if (!auth.ok) {
    return auth.response;
  }

  const { appUser, finalizeResponse, supabase } = auth;

  const parsedBody = await readStudyPartnerRequestBody(request);

  if (parsedBody.tooLarge) {
    return finalizeResponse(
      NextResponse.json(
        { message: "That request is too large. Keep messages to 8,000 characters." },
        { status: 413 },
      ),
    );
  }

  const body = parsedBody.value as {
    message?: string;
    sessionId?: string;
    documentId?: string;
    surface?: string;
    /** Sent instead of a message, by the button under a quiz offer. */
    acceptQuizOffer?: unknown;
    quotedCredits?: unknown;
    replacedQuiz?: unknown;
  } | null;

  const messageResult =
    body?.acceptQuizOffer === undefined
      ? validateStudyPartnerMessage(body?.message)
      : null;

  if (messageResult && !messageResult.ok) {
    return finalizeResponse(
      NextResponse.json(
        { message: messageResult.message },
        { status: messageResult.reason === "too-large" ? 413 : 400 },
      ),
    );
  }

  // The credit allowance already caps what chat costs over a day. This caps
  // how fast it can be asked, which is a different failure: a runaway client
  // can burn a whole day's allowance in seconds, and the student gets no
  // explanation beyond "limit reached".
  const limit = await checkRateLimit(rateLimits.chat, appUser.id);

  if (!limit.ok) {
    return finalizeResponse(
      NextResponse.json(
        { message: "You are sending messages too quickly. Wait a moment." },
        {
          status: 429,
          headers: { "retry-after": String(retryAfterSeconds(limit)) },
        },
      ),
    );
  }

  if (!messageResult) {
    return finalizeResponse(
      await acceptQuizOffer({
        user: appUser,
        supabase,
        messageId: body?.acceptQuizOffer,
        quotedCredits: body?.quotedCredits,
        replacedQuiz: body?.replacedQuiz,
      }),
    );
  }

  const message = messageResult.message;

  const surface =
    body?.surface === "WIDGET"
      ? ChatSessionSurface.WIDGET
      : ChatSessionSurface.WORKSPACE;
  const isWidget = surface === ChatSessionSurface.WIDGET;

  const sessionId = body?.sessionId?.trim() || "";
  const documentFieldProvided = typeof body?.documentId === "string";
  const attachedDocumentId = body?.documentId?.trim() || "";

  const existingSession = sessionId
    ? await prisma.chatSession.findFirst({
        where: {
          id: sessionId,
          userId: appUser.id,
          mode: { not: ChatSessionMode.RESEARCH },
        },
        select: {
          id: true,
          title: true,
          surface: true,
          documentId: true,
          messages: {
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: studyPartnerHistoryMessages,
            select: {
              role: true,
              content: true,
            },
          },
        },
      })
    : null;

  if (sessionId && !existingSession) {
    return finalizeResponse(
      NextResponse.json({ message: conversationNotFoundMessage }, { status: 404 }),
    );
  }

  if (!isAnyChatProviderConfigured()) {
    return finalizeResponse(
      NextResponse.json(
        { message: aiNotSetUp("study-partner").message },
        { status: 503 },
      ),
    );
  }

  const resolvedDocumentId = documentFieldProvided
    ? attachedDocumentId || null
    : existingSession?.documentId || null;

  const attachedDocument = resolvedDocumentId
    ? await prisma.document.findFirst({
        where: {
          id: resolvedDocumentId,
          userId: appUser.id,
        },
        // A superset of documentGroundingSelect: the same record answers the
        // question and, when the message turns out to ask for a quiz, prices
        // the offer — without a second lookup.
        select: quizGenerationDocumentSelect,
      })
    : null;

  if (resolvedDocumentId && !attachedDocument) {
    return finalizeResponse(
      NextResponse.json(
        { message: "Attached document not found." },
        { status: 404 },
      ),
    );
  }

  if (existingSession && !(await keepWidgetSession(existingSession))) {
    return finalizeResponse(
      NextResponse.json({ message: conversationNotFoundMessage }, { status: 404 }),
    );
  }

  // Widget threads appear in neither the sidebar nor any page, so there is
  // nothing on the server to revalidate for them.
  const revalidateChat = () => {
    if (!isWidget) {
      revalidatePath("/study-partner");

      if (attachedDocument?.id) {
        revalidatePath(`/documents/${attachedDocument.id}`);
      }
    }
  };
  const isFirstTurn = !existingSession || existingSession.messages.length === 0;
  const turnFields = {
    userId: appUser.id,
    sessionId: existingSession?.id ?? null,
    surface,
    message,
    document: attachedDocument,
  };

  // "Quiz me" is a request to build something rather than to answer
  // something, so it is routed away from the reply chain entirely — see
  // src/features/study-partner/domain/quiz-intent.ts for why that decision is made with rules
  // instead of by asking a model. It is answered with an offer, which asks no
  // AI and so takes no hold: only the offer's button makes the quiz.
  const quizIntent = detectQuizIntent(message);

  if (quizIntent) {
    const events: Array<Record<string, unknown>> = [];

    try {
      const { content, offer } = await proposeChatQuiz({
        userId: appUser.id,
        intent: quizIntent,
        attachedDocument,
        supabase,
      });
      const title = isFirstTurn ? buildSessionTitle(message) : existingSession!.title;
      const { sessionId: savedSessionId, replyId } = await saveTurn({
        ...turnFields,
        title,
        reply: { content, provider: null, model: null, degradedGrounding: false },
        withReplyId: offer !== null,
      });

      revalidateChat();
      events.push({ type: "chunk", text: content });

      if (offer && replyId) {
        events.push({ type: "quiz_offer", offer: { messageId: replyId, ...offer } });
      }

      events.push({
        type: "done",
        sessionId: savedSessionId,
        sessionTitle: title,
        documentId: attachedDocument?.id ?? null,
        documentTitle: attachedDocument?.title ?? null,
      });
    } catch (error) {
      events.push({
        type: "error",
        message: getErrorMessage(
          error,
          "Study partner reply failed. Try again in a moment.",
          "study-partner quiz offer",
        ),
      });
    }

    return finalizeResponse(
      new Response(events.map((event) => `${JSON.stringify(event)}\n`).join(""), {
        headers: streamHeaders,
      }),
    );
  }

  const documentContext = attachedDocument
    ? await buildDocumentGroundingContext(attachedDocument, supabase)
    : undefined;

  // Only the floating helper doubles as a way to get around the app; the
  // full chat page is already a destination rather than a signpost.
  const navigation = isWidget ? await buildNavigationContext(appUser.id) : undefined;

  // Which model is asked first, and how far its reply may stray from the
  // attached document. Read once here rather than inside the chain, so the AI
  // layer stays free of preference reads.
  const chatPreferences = await readPreferences(appUser.id);

  const history = existingSession
    ? [...existingSession.messages]
        .reverse()
        .map((chatMessage) => ({
          role:
            chatMessage.role === ChatMessageRole.USER
              ? ("USER" as const)
              : ("ASSISTANT" as const),
          content: chatMessage.content,
        }))
    : [];

  // Sized from what is actually about to be sent — the message, the history
  // window, and any attached document — none of which comes from the client
  // as a number it could shrink.
  const estimate = estimateChatTurn({
    message,
    history,
    document: documentContext,
    navigation,
  });

  let turn;

  try {
    turn = await beginMeteredTurn({
      userId: appUser.id,
      timeZone: appUser.timeZone,
      feature: UsageFeature.CHAT,
      estimate,
      needsGemini: needsGemini(documentContext),
    });
  } catch (error) {
    if (isUsageLimitError(error)) {
      return finalizeResponse(
        NextResponse.json(
          { message: error.message, usage: error.snapshot },
          { status: 429 },
        ),
      );
    }

    throw error;
  }

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      // The whole turn runs inside the metering context, so every provider
      // call the chain makes — a fallback draft, its reformat pass, the
      // title — is charged to this message rather than going unmetered.
      await turn.run(async () => {
        let fullText = "";
        let replyProvider: AiProvider = AiProvider.GEMINI;
        let replyModel: string = geminiChatModel;
        let degradedGrounding = false;

        try {
          for await (const event of streamStudyPartnerReply({
            message,
            history,
            document: documentContext,
            navigation,
            preferredProvider: chatPreferences.preferredProvider,
            grounding: chatPreferences.grounding,
          })) {
            if (event.type === "meta") {
              replyProvider = event.provider;
              replyModel = event.model;
              degradedGrounding = event.degradedGrounding;
              controller.enqueue(
                encodeLine({
                  type: "meta",
                  provider: event.provider,
                  model: event.model,
                  degradedGrounding: event.degradedGrounding,
                }),
              );
              continue;
            }

            fullText += event.text;
            controller.enqueue(encodeLine({ type: "chunk", text: event.text }));
          }

          if (!fullText.trim()) {
            throw new Error("Study partner returned an empty reply.");
          }

          // Named once from the opening exchange, like ChatGPT. Falls back to
          // the trimmed first message so a naming failure cannot fail the send.
          // Widget threads are never listed anywhere, so spending a provider
          // call on naming one would be pure waste.
          const sessionTitle = !isFirstTurn
            ? existingSession!.title
            : isWidget
              ? buildSessionTitle(message)
              : ((await generateChatTitle({ message, reply: fullText })) ??
                buildSessionTitle(message));

          const { sessionId: targetSessionId } = await saveTurn({
            ...turnFields,
            title: sessionTitle,
            reply: {
              content: fullText,
              provider: replyProvider,
              model: replyModel,
              degradedGrounding,
            },
          });

          revalidateChat();

          controller.enqueue(
            encodeLine({
              type: "done",
              sessionId: targetSessionId,
              sessionTitle,
              documentId: attachedDocument?.id ?? null,
              documentTitle: attachedDocument?.title ?? null,
            }),
          );
        } catch (error) {
          controller.enqueue(
            encodeLine({
              type: "error",
              message: getErrorMessage(
                error,
                "Study partner reply failed. Try again in a moment.",
                "study-partner stream",
              ),
            }),
          );
        } finally {
          try {
            const usage = await turn.settle();

            controller.enqueue(encodeLine({ type: "usage", usage }));
          } catch (error) {
            // The bar refreshing is never worth failing a delivered reply
            // over; the client refetches on focus anyway.
            console.error("[study-partner] could not report usage:", error);
          }

          controller.close();
        }
      });
    },
  });

  return finalizeResponse(
    new Response(stream, { headers: streamHeaders }),
  );
}
