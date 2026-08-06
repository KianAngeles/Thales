import { revalidatePath } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import { ChatMessageRole, ChatSessionMode } from "@prisma/client";
import { getAppUserByAuthId } from "@/app/_lib/auth/users";
import {
  geminiChatModel,
  isGeminiConfigured,
  streamGeminiStudyPartnerReply,
} from "@/app/_lib/gemini";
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

  if (!isGeminiConfigured()) {
    return NextResponse.json(
      {
        message:
          "Gemini is not configured yet. Add GEMINI_API_KEY before using study partner chat.",
      },
      { status: 503 },
    );
  }

  const body = (await request.json().catch(() => null)) as {
    message?: string;
    sessionId?: string;
    documentId?: string;
  } | null;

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
        select: {
          id: true,
          title: true,
          content: true,
          storageBucket: true,
          storagePath: true,
          originalFileName: true,
          fileMimeType: true,
          summary: {
            select: {
              content: true,
            },
          },
        },
      })
    : null;

  if (resolvedDocumentId && !attachedDocument) {
    return NextResponse.json(
      { message: "Attached document not found." },
      { status: 404 },
    );
  }

  let file: { mimeType: string; dataBase64: string } | undefined;

  if (attachedDocument?.storageBucket && attachedDocument.storagePath) {
    const { data, error } = await supabase.storage
      .from(attachedDocument.storageBucket)
      .download(attachedDocument.storagePath);

    if (!error && data) {
      file = {
        mimeType: attachedDocument.fileMimeType || "application/pdf",
        dataBase64: Buffer.from(await data.arrayBuffer()).toString("base64"),
      };
    }
  }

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

      try {
        for await (const chunk of streamGeminiStudyPartnerReply({
          message,
          history,
          attachedDocument: attachedDocument
            ? {
                title: attachedDocument.title,
                content: attachedDocument.content,
                summary: attachedDocument.summary?.content,
                fileName: attachedDocument.originalFileName,
                file,
              }
            : undefined,
        })) {
          fullText += chunk;
          controller.enqueue(encodeLine({ type: "chunk", text: chunk }));
        }

        if (!fullText.trim()) {
          throw new Error("Gemini returned an empty study-partner reply.");
        }

        const isFirstTurn = !existingSession || existingSession.messages.length === 0;
        const sessionTitle = isFirstTurn ? buildSessionTitle(message) : existingSession!.title;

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
                    model: geminiChatModel,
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
                    model: geminiChatModel,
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

        revalidatePath("/study-partner");

        if (attachedDocument?.id) {
          revalidatePath(`/documents/${attachedDocument.id}`);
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
