import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/src/lib/db/client";
import { readChatDocumentSizes } from "@/src/features/study-partner/server/message-price";
import { buildNavigationContext } from "@/src/features/study-partner/server/navigation-context";
import {
  getWidgetSessionForContext,
  sweepExpiredWidgetSessions,
} from "@/src/features/study-partner/server/sessions";
import { chatMessageProvider } from "@/src/features/usage/domain/estimates";
import { requireApiUser } from "@/src/server/guards/require-api-user";

/**
 * What the line under the box needs besides the thread, null when no AI is set
 * up. The sizes come with the thread, so a price never takes its own request.
 */
async function readMessagePricing(userId: string, documentId: string | null) {
  const provider = chatMessageProvider();

  if (!provider) {
    return null;
  }

  const [navigation, sizes] = await Promise.all([
    buildNavigationContext(userId),
    documentId ? readChatDocumentSizes(userId, { documentId }) : null,
  ]);

  return {
    provider,
    navigationChars: navigation.length,
    document: (documentId && sizes?.get(documentId)) || null,
  };
}

/**
 * The floating helper's thread for whatever page the user is on: one per
 * document, plus one shared thread everywhere else. Widget traffic also runs
 * bounded global retention maintenance without tying deletion to the owner.
 */
export async function GET(request: NextRequest) {
  const auth = await requireApiUser(request, { mode: "json" });

  if (!auth.ok) {
    return auth.response;
  }

  const { appUser } = auth;

  await sweepExpiredWidgetSessions();

  const requestedDocumentId =
    request.nextUrl.searchParams.get("documentId")?.trim() || null;

  const document = requestedDocumentId
    ? await prisma.document.findFirst({
        where: {
          id: requestedDocumentId,
          userId: appUser.id,
        },
        select: {
          id: true,
          title: true,
        },
      })
    : null;

  const [session, messagePricing] = await Promise.all([
    getWidgetSessionForContext({
      userId: appUser.id,
      documentId: document?.id ?? null,
    }),
    // Without a price the line under the box says nothing; the thread still opens.
    readMessagePricing(appUser.id, document?.id ?? null).catch((error: unknown) => {
      console.error("[study-partner.widget] could not price a message:", error);
      return null;
    }),
  ]);

  const payload = {
    sessionId: session?.id ?? null,
    documentId: document?.id ?? null,
    documentTitle: document?.title ?? null,
    messagePricing,
    messages:
      session?.messages.map((message) => ({
        id: message.id,
        role: message.role,
        content: message.content,
        createdAt: message.createdAt,
        model: message.model,
        provider: message.provider,
        degradedGrounding: message.degradedGrounding,
        attachedDocumentTitle: message.attachedDocumentTitle,
        // A quiz started from the helper stays startable when the thread is
        // resumed on the next page, not just in the tab that made it.
        quiz: message.quiz,
        quizOffer: message.quizOffer,
      })) ?? [],
  };

  return auth.finalizeResponse(NextResponse.json(payload));
}
