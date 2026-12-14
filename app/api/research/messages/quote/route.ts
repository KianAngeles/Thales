import { NextResponse, type NextRequest } from "next/server";
import { requireApiUser } from "@/src/server/guards/require-api-user";
import { checkRateLimit, rateLimits, retryAfterSeconds } from "@/src/server/guards/rate-limit";
import { prepareAskAgain } from "@/src/features/research/server/ask-again";
import { isAnyChatProviderConfigured } from "@/src/features/study-partner/server/chain";
import { readOwnedProject } from "@/src/features/research/server/projects";
import { buildResearchChatContext } from "@/src/features/research/server/research-chat";

// The price of asking a flagged reply again, shown before the student confirms.
// Free: it reads, estimates and answers. It never meters and never writes, and
// it shares its composition with the messages route so the two cannot disagree.
export async function POST(request: NextRequest) {
  const auth = await requireApiUser(request, { mode: "json" });
  if (!auth.ok) return auth.response;
  const { appUser, finalizeResponse } = auth;

  const limit = await checkRateLimit(rateLimits.chat, appUser.id);
  if (!limit.ok) {
    return finalizeResponse(NextResponse.json(
      { message: "You are sending messages too quickly. Wait a moment." },
      { status: 429, headers: { "retry-after": String(retryAfterSeconds(limit)) } },
    ));
  }

  let body: { projectId?: unknown; sessionId?: unknown; messageId?: unknown };
  try {
    body = await request.json();
  } catch {
    return finalizeResponse(NextResponse.json({ message: "Malformed request." }, { status: 400 }));
  }
  const projectId = String(body.projectId ?? "").trim();
  const sessionId = String(body.sessionId ?? "").trim();
  const messageId = String(body.messageId ?? "").trim();
  if (!projectId || !sessionId || !messageId) {
    return finalizeResponse(NextResponse.json({ message: "A project, chat and reply are all required." }, { status: 400 }));
  }

  const project = await readOwnedProject(appUser.id, projectId);
  if (!project) {
    return finalizeResponse(NextResponse.json({ message: "That project could not be found." }, { status: 404 }));
  }
  const context = await buildResearchChatContext(appUser.id, projectId, project.title);
  if (!context) {
    return finalizeResponse(NextResponse.json({ message: "Add a source this project can read before asking again." }, { status: 409 }));
  }

  if (!isAnyChatProviderConfigured()) {
    return finalizeResponse(NextResponse.json(
      { message: "No AI provider is configured yet. Add GEMINI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY to use the project chat." },
      { status: 503 },
    ));
  }

  const prepared = await prepareAskAgain({ userId: appUser.id, projectId, sessionId, messageId }, context);
  if (!prepared) {
    return finalizeResponse(NextResponse.json({ message: "That reply could not be found." }, { status: 404 }));
  }
  return finalizeResponse(NextResponse.json({ credits: prepared.estimate.credits, question: prepared.turn.question }));
}
