import { NextResponse, type NextRequest } from "next/server";
import { getAppUserByAuthId } from "@/app/_lib/auth/users";
import { prisma } from "@/src/lib/db/client";
import {
  getWidgetSessionForContext,
  sweepExpiredWidgetSessions,
} from "@/app/_lib/study-partner";
import { createServerSupabaseClient } from "@/src/lib/supabase/server";

/**
 * The floating helper's thread for whatever page the user is on: one per
 * document, plus one shared thread everywhere else. Expired conversations
 * are swept on the way through, which is what enforces the 24-hour life.
 */
export async function GET(request: NextRequest) {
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

  return NextResponse.json({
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
  });
}
