"use server";

import { ChatSessionMode, ChatMessageRole, UsageFeature } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { readPreferences } from "@/src/features/settings/server/read";
import { needsGemini } from "@/src/lib/ai/turn-attempts";
import { prisma } from "@/src/lib/db/client";
import { requireOnboardedAppUser } from "@/src/server/auth/session";
import { createServerSupabaseClient } from "@/src/lib/supabase/server";
import {
  generateChatTitle,
  generateStudyPartnerReply,
  isAnyChatProviderConfigured,
} from "@/src/features/study-partner/server/chain";
import {
  buildDocumentGroundingContext,
  documentGroundingSelect,
} from "@/src/features/documents/server/grounding";
import { estimateChatTurn } from "@/src/features/usage/domain/estimates";
import { runMetered } from "@/src/features/usage/server/meter";
import { getErrorMessage } from "@/src/lib/errors";
import { projectChatScope } from "@/src/features/research/server/chats";
import { buildSessionTitle } from "@/src/features/study-partner/domain/session-title";
import { keepWidgetSession } from "@/src/features/study-partner/server/sessions";
import { studyPartnerHistoryMessages, validateStudyPartnerMessage } from "@/src/features/study-partner/domain/message";
import { aiNotSetUp } from "@/src/lib/ai/provider-errors";

export type StudyPartnerFormState = {
  message?: string;
};

export type ChatSessionActionResult =
  | { success: true }
  | { success: false; message: string };

function getRedirectTarget(input: {
  returnTo: string;
  sessionId: string;
  documentId?: string | null;
}) {
  if (input.returnTo === "document" && input.documentId) {
    return `/documents/${input.documentId}#study-partner`;
  }

  return `/study-partner?session=${input.sessionId}`;
}

function revalidateChatRoutes(documentIds: Array<string | null | undefined>) {
  revalidatePath("/study-partner");

  for (const documentId of documentIds) {
    if (documentId) {
      revalidatePath(`/documents/${documentId}`);
    }
  }
}

export async function sendStudyPartnerMessageAction(
  _prevState: StudyPartnerFormState,
  formData: FormData,
): Promise<StudyPartnerFormState> {
  const appUser = await requireOnboardedAppUser();
  const messageResult = validateStudyPartnerMessage(formData.get("message"));
  const sessionId = String(formData.get("sessionId") ?? "").trim();
  const attachedDocumentId = String(formData.get("documentId") ?? "").trim();
  const documentFieldProvided = formData.has("documentId");
  const returnTo = String(formData.get("returnTo") ?? "study-partner").trim();
  const returnDocumentId = String(formData.get("returnDocumentId") ?? "").trim();

  if (!messageResult.ok) {
    return { message: messageResult.message };
  }

  const message = messageResult.message;

  if (!isAnyChatProviderConfigured()) {
    return { message: aiNotSetUp("study-partner").message };
  }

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
    return {
      message: "Conversation not found.",
    };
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
    return {
      message: "Attached document not found.",
    };
  }

  if (existingSession && !(await keepWidgetSession(existingSession))) {
    return { message: "Conversation not found." };
  }

  let redirectTarget = "";

  try {
    const documentContext = attachedDocument
      ? await buildDocumentGroundingContext(
          attachedDocument,
          await createServerSupabaseClient(),
        )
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

    const isFirstTurn = !existingSession || existingSession.messages.length === 0;

    const { value: turn } = await runMetered(
      {
        userId: appUser.id,
        timeZone: appUser.timeZone,
        feature: UsageFeature.CHAT,
        estimate: estimateChatTurn({
          message,
          history,
          document: documentContext,
        }),
        needsGemini: needsGemini(documentContext),
      },
      async () => {
        const preferences = await readPreferences(appUser.id);
        const reply = await generateStudyPartnerReply({
          message,
          history,
          document: documentContext,
          preferredProvider: preferences.preferredProvider,
          grounding: preferences.grounding,
        });

        // Named once from the opening exchange; falls back to the trimmed
        // first message so a naming failure cannot fail the send.
        const title = isFirstTurn
          ? ((await generateChatTitle({ message, reply: reply.content })) ??
            buildSessionTitle(message))
          : "";

        return { reply, title };
      },
    );

    const generated = turn.reply;
    const generatedTitle = turn.title;

    let targetSessionId = existingSession?.id ?? "";

    if (existingSession) {
      await prisma.chatSession.update({
        where: {
          id: existingSession.id,
        },
        data: {
          title: isFirstTurn ? generatedTitle : existingSession.title,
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
                content: generated.content,
                model: generated.model,
                provider: generated.provider,
                degradedGrounding: generated.degradedGrounding,
              },
            ],
          },
        },
        select: {
          id: true,
        },
      });
      targetSessionId = existingSession.id;
    } else {
      const createdSession = await prisma.chatSession.create({
        data: {
          userId: appUser.id,
          title: generatedTitle,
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
                content: generated.content,
                model: generated.model,
                provider: generated.provider,
                degradedGrounding: generated.degradedGrounding,
              },
            ],
          },
        },
        select: {
          id: true,
        },
      });

      targetSessionId = createdSession.id;
    }

    revalidateChatRoutes([
      existingSession?.documentId,
      attachedDocument?.id,
      returnDocumentId || null,
    ]);
    redirectTarget = getRedirectTarget({
      returnTo,
      sessionId: targetSessionId || existingSession?.id || "",
      documentId: returnDocumentId || attachedDocument?.id || null,
    });
  } catch (error) {
    return {
      message: getErrorMessage(
        error,
        "Study partner reply failed. Try again in a moment.",
        "study-partner action",
      ),
    };
  }

  redirect(redirectTarget);
}

function revalidateResearchChatRoutes(projectId: string | null) {
  if (!projectId) return;
  revalidatePath("/research");
  revalidatePath("/research/" + projectId);
}

export async function renameStudyPartnerSessionAction(
  sessionId: string,
  title: string,
  projectId?: string,
): Promise<{ success: true; title: string } | Extract<ChatSessionActionResult, { success: false }>> {
  const appUser = await requireOnboardedAppUser();
  const trimmedTitle = title.trim().slice(0, 120);

  if (!trimmedTitle) {
    return { success: false, message: "Enter a title." };
  }

  const where = { id: sessionId, userId: appUser.id, ...(projectId ? projectChatScope(appUser.id, projectId) : {}) };
  const session = await prisma.chatSession.findFirst({ where, select: { researchProjectId: true } });
  if (!session) return { success: false, message: "Conversation not found." };

  const { count } = await prisma.chatSession.updateMany({ where, data: { title: trimmedTitle } });
  if (!count) return { success: false, message: "Conversation not found." };

  revalidatePath("/study-partner");
  revalidateResearchChatRoutes(session.researchProjectId);

  return { success: true, title: trimmedTitle };
}

export async function toggleStudyPartnerSessionPinAction(
  sessionId: string,
  pinned: boolean,
): Promise<ChatSessionActionResult> {
  const appUser = await requireOnboardedAppUser();

  const session = await prisma.chatSession.findFirst({
    where: {
      id: sessionId,
      userId: appUser.id,
    },
    select: {
      id: true,
    },
  });

  if (!session) {
    return { success: false, message: "Conversation not found." };
  }

  await prisma.chatSession.update({
    where: {
      id: session.id,
    },
    data: {
      pinned,
    },
  });

  revalidatePath("/study-partner");

  return { success: true };
}

export async function deleteStudyPartnerSessionAction(
  sessionId: string,
  projectId?: string,
): Promise<ChatSessionActionResult> {
  const appUser = await requireOnboardedAppUser();

  const where = { id: sessionId, userId: appUser.id, ...(projectId ? projectChatScope(appUser.id, projectId) : {}) };
  const session = await prisma.chatSession.findFirst({
    where,
    select: { documentId: true, researchProjectId: true },
  });
  if (!session) return { success: false, message: "Conversation not found." };

  const { count } = await prisma.chatSession.deleteMany({ where });
  if (!count) return { success: false, message: "Conversation not found." };

  revalidateChatRoutes([session.documentId]);
  revalidateResearchChatRoutes(session.researchProjectId);

  return { success: true };
}
