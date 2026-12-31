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
  generateStudyPartnerReply,
  isAnyChatProviderConfigured,
} from "@/src/features/study-partner/server/chain";
import {
  buildDocumentGroundingContext,
  documentGroundingSelect,
} from "@/src/features/documents/server/grounding";
import { tooLongForOneMessage } from "@/src/features/usage/domain/chat-message-price";
import { estimateChatTurn } from "@/src/features/usage/domain/estimates";
import { runMetered } from "@/src/features/usage/server/meter";
import { getErrorMessage } from "@/src/lib/errors";
import { projectChatScope } from "@/src/features/research/server/chats";
import { buildSessionTitle } from "@/src/features/study-partner/domain/session-title";
import { isChatDeleted } from "@/src/features/study-partner/server/chat-deleted";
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
  const startedAt = Date.now();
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

    // Named as in the streaming route.
    const title = existingSession?.messages.length
      ? existingSession.title
      : buildSessionTitle(message) || attachedDocument?.title || "New chat";

    const saveReply = async (generated: Awaited<ReturnType<typeof generateStudyPartnerReply>>) => {
      const data = {
        title,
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
      };
      const select = { id: true };
      const saved = existingSession
        ? await prisma.chatSession.update({ where: { id: existingSession.id }, data, select })
        : await prisma.chatSession.create({ data: { ...data, userId: appUser.id }, select });

      return saved.id;
    };

    const { value: turn } = await runMetered(
      {
        userId: appUser.id,
        timeZone: appUser.timeZone,
        startedAt,
        feature: UsageFeature.CHAT,
        estimate: estimateChatTurn({
          message,
          history,
          document: documentContext,
        }),
        // As in the streaming route.
        storeChargedCredits: true,
        needsGemini: needsGemini(documentContext),
        overWholeDay: documentContext && tooLongForOneMessage.bind(null, {
          hasPdf: documentContext.hasPdfSource,
          shortestCredits: estimateChatTurn({ message: "", history, document: documentContext }).credits,
        }),
        waiveOnFailure: true,
      },
      async () => {
        const preferences = await readPreferences(appUser.id);
        const generated = await generateStudyPartnerReply({
          message,
          history,
          document: documentContext,
          preferredProvider: preferences.preferredProvider,
          grounding: preferences.grounding,
        });

        // Saved in here, so that a reply that couldn't be is free.
        try {
          return { sessionId: await saveReply(generated) };
        } catch (error) {
          // The student deleted the chat meanwhile: returned, so it's charged.
          if (existingSession && await isChatDeleted({ id: existingSession.id, userId: appUser.id }, "study-partner.chat")) {
            return { error };
          }

          throw error;
        }
      },
    );

    if ("error" in turn) {
      throw turn.error;
    }

    revalidateChatRoutes([
      existingSession?.documentId,
      attachedDocument?.id,
      returnDocumentId || null,
    ]);
    redirectTarget = getRedirectTarget({
      returnTo,
      sessionId: turn.sessionId,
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
