import { revalidatePath } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import {
  ChatMessageRole,
  ChatReplyProvider,
  ChatSessionMode,
  ChatSessionSurface,
} from "@prisma/client";
import { getAppUserByAuthId } from "@/app/_lib/auth/users";
import { buildNavigationContext } from "@/app/_lib/ai/navigation-context";
import {
  generateChatTitle,
  isAnyChatProviderConfigured,
  streamStudyPartnerReply,
} from "@/app/_lib/ai/study-partner-chain";
import {
  buildDocumentGroundingContext,
  documentGroundingSelect,
} from "@/app/_lib/document-grounding";
import { geminiChatModel } from "@/app/_lib/gemini";
import { prisma } from "@/app/_lib/prisma";
import { createServerSupabaseClient } from "@/app/_lib/supabase/server";

function buildSessionTitle(message: string) {
  const normalized = message.replace(/\s+/g, " ").trim();

  if (normalized.length <= 64) {
    return normalized;
  }

  return `${normalized.slice(0, 61).trimEnd()}...`;
}

function encodeLine(payload: Record<string, unknown>) {
  return new TextEncoder().encode(`${JSON.stringify(payload)}\n`);
}

export async function POST(request: NextRequest) {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ message: "Not authenticated." }, { status: 401 });
  }

  const appUser = await getAppUserByAuthId(user.id);

  if (!appUser || !appUser.onboardingCompleted) {
    return NextResponse.json(
      { message: "Account setup is not complete." },
      { status: 403 },
    );
  }

  if (!isAnyChatProviderConfigured()) {
    return NextResponse.json(
      {
        message:
          "No AI provider is configured yet. Add GEMINI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY before using study partner chat.",
      },
      { status: 503 },
    );
  }

  const body = (await request.json().catch(() => null)) as {
    message?: string;
    sessionId?: string;
    documentId?: string;
    surface?: string;
  } | null;

  const surface =
    body?.surface === "WIDGET"
      ? ChatSessionSurface.WIDGET
      : ChatSessionSurface.WORKSPACE;
  const isWidget = surface === ChatSessionSurface.WIDGET;

  const message = body?.message?.trim();

  if (!message) {
    return NextResponse.json(
      { message: "Enter a message before sending it to Study Partner." },
      { status: 400 },
    );
  }

  const sessionId = body?.sessionId?.trim() || "";
  const documentFieldProvided = typeof body?.documentId === "string";
  const attachedDocumentId = body?.documentId?.trim() || "";

  const existingSession = sessionId
    ? await prisma.chatSession.findFirst({
        where: {
          id: sessionId,
          userId: appUser.id,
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
    return NextResponse.json({ message: "Conversation not found." }, { status: 404 });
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
        select: documentGroundingSelect,
      })
    : null;

  if (resolvedDocumentId && !attachedDocument) {
    return NextResponse.json(
      { message: "Attached document not found." },
      { status: 404 },
    );
  }

  const documentContext = attachedDocument
    ? await buildDocumentGroundingContext(attachedDocument, supabase)
    : undefined;

  // Only the floating helper doubles as a way to get around the app; the
  // full chat page is already a destination rather than a signpost.
  const navigation = isWidget
    ? await buildNavigationContext(appUser.id)
    : undefined;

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

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let fullText = "";
      let replyProvider: ChatReplyProvider = ChatReplyProvider.GEMINI;
      let replyModel = geminiChatModel;
      let degradedGrounding = false;

      try {
        for await (const event of streamStudyPartnerReply({
          message,
          history,
          document: documentContext,
          navigation,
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
            message:
              error instanceof Error
                ? error.message
                : "Study partner reply failed. Try again in a moment.",
          }),
        );
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "application/x-ndjson; charset=utf-8",
      "cache-control": "no-cache, no-transform",
    },
  });
}
