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
import type { QuizChatAction } from "@/src/features/study-partner/domain/quiz-chat-action";
import { quizGenerationDocumentSelect } from "@/src/features/quizzes/server/generation";
import {
  createChatQuiz,
  resolveChatQuizTarget,
} from "@/src/features/study-partner/server/quiz";
import { estimateChatTurn } from "@/src/features/usage/domain/estimates";
import { needsGemini } from "@/src/lib/ai/turn-attempts";
import { beginMeteredTurn, isUsageLimitError } from "@/src/features/usage/server/meter";
import { buildSessionTitle } from "@/src/features/study-partner/domain/session-title";
import { getErrorMessage } from "@/src/lib/errors";
import { validateStudyPartnerMessage } from "@/src/features/study-partner/domain/message";
import { readStudyPartnerRequestBody } from "@/src/features/study-partner/server/message-request";

function encodeLine(payload: Record<string, unknown>) {
  return new TextEncoder().encode(`${JSON.stringify(payload)}\n`);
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
  } | null;

  const messageResult = validateStudyPartnerMessage(body?.message);

  if (!messageResult.ok) {
    return finalizeResponse(
      NextResponse.json(
        { message: messageResult.message },
        { status: messageResult.reason === "too-large" ? 413 : 400 },
      ),
    );
  }

  const message = messageResult.message;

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
          documentId: true,
          messages: {
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: 12,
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
      NextResponse.json({ message: "Conversation not found." }, { status: 404 }),
    );
  }

  if (!isAnyChatProviderConfigured()) {
    return finalizeResponse(
      NextResponse.json(
        {
          message:
            "No AI provider is configured yet. Add GEMINI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY before using study partner chat.",
        },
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
        // question and, when the message turns out to ask for a quiz, gets
        // generated from — without a second lookup.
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

  const documentContext = attachedDocument
    ? await buildDocumentGroundingContext(attachedDocument, supabase)
    : undefined;

  // "Quiz me" is a request to build something rather than to answer
  // something, so it is routed away from the reply chain entirely — see
  // src/features/study-partner/domain/quiz-intent.ts for why that decision is made with rules
  // instead of by asking a model.
  const quizIntent = detectQuizIntent(message);

  // Only the floating helper doubles as a way to get around the app; the
  // full chat page is already a destination rather than a signpost. A quiz
  // turn never reaches the reply chain, so it needs neither.
  const navigation =
    isWidget && !quizIntent ? await buildNavigationContext(appUser.id) : undefined;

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
    quizIntent,
  });

  let turn;

  try {
    turn = await beginMeteredTurn({
      userId: appUser.id,
      timeZone: appUser.timeZone,
      feature: UsageFeature.CHAT,
      estimate,
      // A quiz may be made from another document, so its own chain decides.
      needsGemini: needsGemini(quizIntent ? undefined : documentContext),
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
        let replyProvider: AiProvider | null = AiProvider.GEMINI;
        let replyModel: string | null = geminiChatModel;
        let degradedGrounding = false;
        let quizAction: QuizChatAction | null = null;
        // From the moment a quiz is started until it is saved. A turn that
        // ends in between left the student with nothing, so it costs 0.
        let quizUnmade = false;

        try {
          if (quizIntent) {
            const target = await resolveChatQuizTarget({
              userId: appUser.id,
              intent: quizIntent,
              groundedDocument: attachedDocument,
            });

            if (target.kind === "document") {
              // Sent before generation starts: writing a quiz takes long
              // enough that an empty thread reads as a request that failed.
              controller.enqueue(
                encodeLine({
                  type: "quiz_pending",
                  documentTitle: target.document.title,
                }),
              );

              quizUnmade = true;
              const outcome = await createChatQuiz({
                userId: appUser.id,
                document: target.document,
                intent: quizIntent,
                supabase,
                // Already built above when the quiz comes from the document
                // this conversation is grounded in; rebuilding it would
                // download and encode the same PDF twice.
                source:
                  target.document.id === attachedDocument?.id
                    ? documentContext
                    : undefined,
              });

              quizUnmade = outcome.status !== "created";
              fullText = outcome.reply;

              if (outcome.status === "created") {
                quizAction = outcome.quiz;
                replyProvider = outcome.provider;
                replyModel = outcome.model;
                degradedGrounding = outcome.degradedGrounding;

                controller.enqueue(
                  encodeLine({
                    type: "meta",
                    provider: outcome.provider,
                    model: outcome.model,
                    degradedGrounding: outcome.degradedGrounding,
                  }),
                );
              } else {
                // A failed generation is still a real reply, but nothing
                // wrote it, so it carries no model badge.
                replyProvider = null;
                replyModel = null;
              }
            } else {
              fullText = target.reply;
              replyProvider = null;
              replyModel = null;
            }

            controller.enqueue(encodeLine({ type: "chunk", text: fullText }));

            // Emitted only once the row exists, and built entirely from it —
            // so the action the thread renders can never point at a route a
            // model invented.
            if (quizAction) {
              controller.enqueue(encodeLine({ type: "quiz_created", quiz: quizAction }));
            }
          } else {
            for await (const event of streamStudyPartnerReply({
              message,
              history,
              document: documentContext,
              navigation,
              preferredProvider: chatPreferences.preferredProvider,
              grounding: chatPreferences.grounding,
              // From `User`, not `UserPreference` — this route already holds
              // the app user, so it costs no extra read.
              displayName: appUser.displayName,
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
          }

          if (!fullText.trim()) {
            throw new Error("Study partner returned an empty reply.");
          }

          const isFirstTurn = !existingSession || existingSession.messages.length === 0;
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

          let targetSessionId: string;

          if (existingSession) {
            await prisma.chatSession.update({
              where: {
                id: existingSession.id,
              },
              data: {
                title: sessionTitle,
                mode: attachedDocument ? ChatSessionMode.DOCUMENT : ChatSessionMode.GENERAL,
                documentId: attachedDocument?.id ?? null,
                messages: {
                  create: [
                    {
                      role: ChatMessageRole.USER,
                      content: message,
                      attachedDocumentId: attachedDocument?.id ?? null,
                      attachedDocumentTitle: attachedDocument?.title ?? null,
                    },
                    {
                      role: ChatMessageRole.ASSISTANT,
                      content: fullText,
                      model: replyModel,
                      provider: replyProvider,
                      degradedGrounding,
                      // What makes "Start quiz" survive a reload: the thread
                      // rebuilds the action from this row rather than from
                      // client state the refresh threw away.
                      quizSetId: quizAction?.quizSetId ?? null,
                    },
                  ],
                },
              },
            });
            targetSessionId = existingSession.id;
          } else {
            const created = await prisma.chatSession.create({
              data: {
                userId: appUser.id,
                title: sessionTitle,
                mode: attachedDocument ? ChatSessionMode.DOCUMENT : ChatSessionMode.GENERAL,
                surface,
                documentId: attachedDocument?.id ?? null,
                messages: {
                  create: [
                    {
                      role: ChatMessageRole.USER,
                      content: message,
                      attachedDocumentId: attachedDocument?.id ?? null,
                      attachedDocumentTitle: attachedDocument?.title ?? null,
                    },
                    {
                      role: ChatMessageRole.ASSISTANT,
                      content: fullText,
                      model: replyModel,
                      provider: replyProvider,
                      degradedGrounding,
                      quizSetId: quizAction?.quizSetId ?? null,
                    },
                  ],
                },
              },
              select: {
                id: true,
              },
            });
            targetSessionId = created.id;
          }

          // Widget threads appear in neither the sidebar nor any page, so
          // there is nothing on the server to revalidate for them.
          if (!isWidget) {
            revalidatePath("/study-partner");

            if (attachedDocument?.id) {
              revalidatePath(`/documents/${attachedDocument.id}`);
            }
          }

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
            const usage = await turn.settle({ waive: quizUnmade });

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
    new Response(stream, {
      headers: {
        "content-type": "application/x-ndjson; charset=utf-8",
        "cache-control": "no-cache, no-transform",
      },
    }),
  );
}
