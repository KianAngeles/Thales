import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/src/lib/db/client";
import {
  getWidgetSessionForContext,
  sweepExpiredWidgetSessions,
} from "@/src/features/study-partner/server/sessions";
import { applyResponseCookies } from "@/src/lib/supabase/route-handler";
import { requireApiUser } from "@/src/server/guards/require-api-user";

/**
 * The floating helper's thread for whatever page the user is on: one per
 * document, plus one shared thread everywhere else. Expired conversations
 * are swept on the way through, which is what enforces the 24-hour life.
 */
export async function GET(request: NextRequest) {
  const auth = await requireApiUser(request, { mode: "json" });

  if (!auth.ok) {
    return auth.response;
  }

  const { appUser } = auth;

  await sweepExpiredWidgetSessions(appUser.id);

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

  const session = await getWidgetSessionForContext({
    userId: appUser.id,
    documentId: document?.id ?? null,
  });

  const payload = {
    sessionId: session?.id ?? null,
    documentId: document?.id ?? null,
    documentTitle: document?.title ?? null,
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
      })) ?? [],
  };

  return applyResponseCookies(auth.response, NextResponse.json(payload));
}
